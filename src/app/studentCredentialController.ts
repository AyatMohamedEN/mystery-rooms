import {getStudentSupabase, isSupabaseConfigured, setStudentAccessToken} from '../lib/supabase';
import {
  renewStudentSessionCredential,
  type CredentialSyncOptions,
} from '../modules/roster/studentJoinApi';
import type {StudentActiveCredential} from '../types';

export interface StudentCredentialSnapshot {
  credential: StudentActiveCredential | null;
  revokedReason: string | null;
}

export interface StudentCredentialControllerDeps {
  isConfigured?: () => boolean;
  setAccessToken?: (accessToken: string | null) => Promise<void>;
  removeAllRealtimeChannels?: () => Promise<unknown>;
  renewCredential?: (
    current: StudentActiveCredential,
    options?: CredentialSyncOptions,
  ) => Promise<StudentActiveCredential>;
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

  function emit() {
    deps.onChange?.({
      credential: currentCredential,
      revokedReason,
    });
  }

  function activate(credential: StudentActiveCredential) {
    epoch += 1;
    renewInFlight = null;
    currentCredential = credential;
    revokedReason = null;
    if (isConfigured()) {
      void setAccessToken(credential.accessToken).catch(() => undefined);
    }
    emit();
  }

  function clear(reason: string | null = null) {
    epoch += 1;
    renewInFlight = null;
    currentCredential = null;
    revokedReason = reason;
    if (isConfigured()) {
      void setAccessToken(null).catch(() => undefined);
      void removeAllRealtimeChannels().catch(() => undefined);
    }
    emit();
  }

  function renewNow(): Promise<boolean> {
    const active = currentCredential;
    if (!active || !isConfigured()) {
      return Promise.resolve(false);
    }
    if (renewInFlight) {
      return renewInFlight;
    }

    const epochAtStart = epoch;
    let task: Promise<boolean> | null = null;
    task = (async () => {
      try {
        const updated = await renewCredential(active, {
          shouldApply: () => epoch === epochAtStart,
        });
        if (epoch !== epochAtStart) {
          return false;
        }
        epoch += 1;
        currentCredential = updated;
        emit();
        return true;
      } catch (err) {
        if (epoch !== epochAtStart) {
          return false;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Your student session has ended. Enter the shared code again to request approval.';
        clear(message);
        return false;
      } finally {
        if (renewInFlight === task) {
          renewInFlight = null;
        }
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
      return {
        credential: currentCredential,
        revokedReason,
      };
    },
  };
}
