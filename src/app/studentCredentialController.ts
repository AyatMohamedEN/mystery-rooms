import {getStudentSupabase, isSupabaseConfigured, setStudentAccessToken} from '../lib/supabase';
import {renewStudentSessionCredential} from '../modules/roster/studentJoinApi';
import type {StudentActiveCredential} from '../types';

export interface StudentCredentialSnapshot {
  credential: StudentActiveCredential | null;
  revokedReason: string | null;
}

export interface StudentCredentialControllerDeps {
  isConfigured?: () => boolean;
  setAccessToken?: (accessToken: string | null) => Promise<void>;
  removeAllRealtimeChannels?: () => Promise<unknown>;
  renewCredential?: (current: StudentActiveCredential) => Promise<StudentActiveCredential>;
  onChange?: (snapshot: StudentCredentialSnapshot) => void;
}

export function createStudentCredentialController(deps: StudentCredentialControllerDeps = {}) {
  const isConfigured = deps.isConfigured ?? (() => isSupabaseConfigured);
  const setAccessToken = deps.setAccessToken ?? setStudentAccessToken;
  const removeAllRealtimeChannels =
    deps.removeAllRealtimeChannels ?? (() => getStudentSupabase().removeAllChannels());
  const renewCredential = deps.renewCredential ?? renewStudentSessionCredential;

  let currentCredential: StudentActiveCredential | null = null;
  let revokedReason: string | null = null;
  let epoch = 0;
  let renewInFlight: Promise<boolean> | null = null;
  // Serialize Realtime auth updates. A delayed old update must never finish after
  // a later clear/activation and leave Realtime using a stale JWT.
  let tokenSyncQueue: Promise<void> = Promise.resolve();

  function emit() {
    deps.onChange?.({credential: currentCredential, revokedReason});
  }

  function queueTokenSync(token: string | null, expectedEpoch: number): Promise<void> {
    const operation = tokenSyncQueue.then(async () => {
      if (epoch !== expectedEpoch || !isConfigured()) return;
      await setAccessToken(token);
    });
    tokenSyncQueue = operation.catch(() => undefined);
    return operation;
  }

  function activate(credential: StudentActiveCredential) {
    const activationEpoch = ++epoch;
    renewInFlight = null;
    currentCredential = credential;
    revokedReason = null;
    if (isConfigured()) {
      void queueTokenSync(credential.accessToken, activationEpoch).catch(() => undefined);
    }
    emit();
  }

  function clear(reason: string | null = null) {
    const clearEpoch = ++epoch;
    renewInFlight = null;
    currentCredential = null;
    revokedReason = reason;
    if (isConfigured()) {
      void queueTokenSync(null, clearEpoch).catch(() => undefined);
      void removeAllRealtimeChannels().catch(() => undefined);
    }
    emit();
  }

  function renewNow(): Promise<boolean> {
    const active = currentCredential;
    if (!active || !isConfigured()) return Promise.resolve(false);
    if (renewInFlight) return renewInFlight;

    const epochAtStart = epoch;
    let task: Promise<boolean> = Promise.resolve(false);
    task = (async () => {
      try {
        // Renewal only obtains credentials. The controller applies the token
        // after confirming this renewal still belongs to the active session.
        const updated = await renewCredential(active);
        if (epoch !== epochAtStart) return false;

        await queueTokenSync(updated.accessToken, epochAtStart);
        if (epoch !== epochAtStart) return false;

        epoch += 1;
        currentCredential = updated;
        emit();
        return true;
      } catch (err) {
        if (epoch !== epochAtStart) return false;
        const message =
          err instanceof Error
            ? err.message
            : 'Your student session has ended. Enter the shared code again to request approval.';
        clear(message);
        return false;
      } finally {
        if (renewInFlight === task) renewInFlight = null;
      }
    })();

    renewInFlight = task;
    return task;
  }

  return {
    activate,
    clear,
    renewNow,
    getSnapshot(): StudentCredentialSnapshot {
      return {credential: currentCredential, revokedReason};
    },
  };
}
