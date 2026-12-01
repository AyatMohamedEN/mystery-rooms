/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

const SUPABASE_URL = 'https://example-project.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_test_anon_key_12345';

process.env.VITE_SUPABASE_URL = SUPABASE_URL;
process.env.VITE_SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;

const mockLocalStorage = createMemoryStorage();
const mockSessionStorage = createMemoryStorage();

Object.defineProperty(globalThis, 'localStorage', {
  value: mockLocalStorage,
  configurable: true,
});
Object.defineProperty(globalThis, 'sessionStorage', {
  value: mockSessionStorage,
  configurable: true,
});

interface RecordedRequest {
  url: string;
  method: string;
  apikey: string | null;
  authorization: string | null;
  body: string | null;
}

const recordedRequests: RecordedRequest[] = [];
let nextClaimAccessToken = 'student-jwt-1';
let nextClaimRefreshToken = 'student-rt-1';
let nextRenewAccessToken = 'student-jwt-2';
let nextRenewRefreshToken = 'student-rt-2';

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const headers = new Headers(init?.headers);
  const body = typeof init?.body === 'string' ? init.body : null;

  recordedRequests.push({
    url,
    method: init?.method ?? 'GET',
    apikey: headers.get('apikey'),
    authorization: headers.get('Authorization'),
    body,
  });

  if (url.endsWith('/functions/v1/student-claim-join')) {
    return new Response(
      JSON.stringify({
        session: {
          access_token: nextClaimAccessToken,
          refresh_token: nextClaimRefreshToken,
          expires_at: Math.floor(Date.now() / 1000) + 1800,
        },
        student_session_id: 'ss-1',
        session_id: 'game-session-1',
        session_student_id: 'roster-student-1',
        display_name: 'Student 3',
        session_expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      }),
      {status: 200, headers: {'Content-Type': 'application/json'}},
    );
  }

  if (url.endsWith('/functions/v1/student-session-renew')) {
    return new Response(
      JSON.stringify({
        session: {
          access_token: nextRenewAccessToken,
          refresh_token: nextRenewRefreshToken,
          expires_at: Math.floor(Date.now() / 1000) + 1800,
        },
        student_session_id: 'ss-1',
        session_id: 'game-session-1',
        session_student_id: 'roster-student-1',
        session_expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      }),
      {status: 200, headers: {'Content-Type': 'application/json'}},
    );
  }

  if (url.includes('/rest/v1/my_student_session')) {
    return new Response(
      JSON.stringify({
        student_session_id: 'ss-1',
        session_id: 'game-session-1',
        session_student_id: 'roster-student-1',
        display_name: 'Student 3',
        session_title: 'Room Mystery',
        session_status: 'in_round',
        expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
        last_seen_at: new Date().toISOString(),
      }),
      {status: 200, headers: {'Content-Type': 'application/json'}},
    );
  }

  if (url.includes('/rest/v1/rpc/secret_keeper_room')) {
    return new Response(
      JSON.stringify([{round_id: 'round-1', room_id: 'room-1', sort_order: 1, label: 'Room 1', image_key: 'room-1.png'}]),
      {status: 200, headers: {'Content-Type': 'application/json'}},
    );
  }

  if (url.includes('/storage/v1/object/sign/room-images/')) {
    return new Response(
      JSON.stringify({signedURL: '/object/sign/room-images/room-1.png?token=signed'}),
      {status: 200, headers: {'Content-Type': 'application/json'}},
    );
  }

  return new Response(JSON.stringify({}), {status: 200, headers: {'Content-Type': 'application/json'}});
}) as typeof fetch;

const {getStudentAccessToken, getStudentSupabase, setStudentAccessToken} = await import(
  '../src/lib/supabase.ts'
);
const {claimApprovedStudentJoin, renewStudentSessionCredential} = await import(
  '../src/modules/roster/studentJoinApi.ts'
);
const {createStudentCredentialController} = await import(
  '../src/app/studentCredentialController.ts'
);

test('student claim installs JWT for PostgREST, RPC, Storage, and Realtime without client.rest.setAuth or browser storage persistence', async () => {
  recordedRequests.length = 0;
  mockLocalStorage.clear();
  mockSessionStorage.clear();

  const credential = await claimApprovedStudentJoin('req-1', 'secret-1234567890abcdef');

  assert.equal(credential.accessToken, 'student-jwt-1');
  assert.equal(credential.refreshToken, 'student-rt-1');
  assert.equal(credential.displayName, 'Student 3');
  assert.equal(getStudentAccessToken(), null);
  await setStudentAccessToken(credential.accessToken);
  assert.equal(getStudentAccessToken(), 'student-jwt-1');

  // PersistSession is disabled / bypassed for student client: zero tokens written to browser storage
  assert.equal(mockLocalStorage.length, 0);
  assert.equal(mockSessionStorage.length, 0);

  const client = getStudentSupabase();
  assert.equal(getStudentAccessToken(), 'student-jwt-1');

  // Realtime client should hold the student JWT and stay in callback mode for heartbeats
  assert.equal(client.realtime.accessTokenValue, 'student-jwt-1');
  assert.equal(
    (client.realtime as unknown as {_isManualToken: () => boolean})._isManualToken(),
    false,
  );

  const channel = client.channel('student-game-events-game-session-1');
  assert.equal(channel.topic, 'realtime:student-game-events-game-session-1');

  // PostgREST table/view query
  const {data: mySession, error: sessionErr} = await client
    .from('my_student_session')
    .select('*')
    .maybeSingle();
  assert.equal(sessionErr, null);
  assert.equal((mySession as {display_name?: string})?.display_name, 'Student 3');

  // PostgREST RPC call
  const {error: rpcErr} = await client.rpc('secret_keeper_room');
  assert.equal(rpcErr, null);

  // Storage signed URL request
  const {data: signed, error: signErr} = await client.storage
    .from('room-images')
    .createSignedUrl('room-1.png', 3600);
  assert.equal(signErr, null);
  assert.ok(signed?.signedUrl.includes('token=signed'));

  const restSelectReq = recordedRequests.find((req) => req.url.includes('/rest/v1/my_student_session'));
  const rpcReq = recordedRequests.find((req) => req.url.includes('/rest/v1/rpc/secret_keeper_room'));
  const storageReq = recordedRequests.find((req) => req.url.includes('/storage/v1/object/sign/room-images/'));

  for (const req of [restSelectReq, rpcReq, storageReq]) {
    assert.ok(req, 'Expected request to be sent');
    assert.equal(req.apikey, SUPABASE_ANON_KEY);
    assert.equal(req.authorization, 'Bearer student-jwt-1');
  }

  // Browser storage must still be empty after all student requests
  assert.equal(mockLocalStorage.length, 0);
  assert.equal(mockSessionStorage.length, 0);
});

test('student session renewal updates REST, Storage, Realtime, and channel join payloads to the new JWT', async () => {
  recordedRequests.length = 0;

  const client = getStudentSupabase();
  const channel = client.channel('student-session-ss-1');
  await setStudentAccessToken('student-jwt-1');

  const current = {
    accessToken: 'student-jwt-1',
    refreshToken: 'student-rt-1',
    tokenExpiresAt: Math.floor(Date.now() / 1000) + 1800,
    sessionExpiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    studentSessionId: 'ss-1',
    sessionId: 'game-session-1',
    sessionStudentId: 'roster-student-1',
    displayName: 'Student 3',
  };

  const renewed = await renewStudentSessionCredential(current);
  assert.equal(renewed.accessToken, 'student-jwt-2');
  assert.equal(getStudentAccessToken(), 'student-jwt-1');
  await setStudentAccessToken(renewed.accessToken);
  assert.equal(renewed.refreshToken, 'student-rt-2');
  assert.equal(getStudentAccessToken(), 'student-jwt-2');
  assert.equal(client.realtime.accessTokenValue, 'student-jwt-2');
  const joinPayload = (
    channel as unknown as {
      channelAdapter: {channel: {joinPush: {payload: () => {access_token?: string}}}};
    }
  ).channelAdapter.channel.joinPush.payload();
  assert.equal(joinPayload.access_token, 'student-jwt-2');

  const renewEdgeReq = recordedRequests.find((req) =>
    req.url.endsWith('/functions/v1/student-session-renew'),
  );
  assert.ok(renewEdgeReq);
  assert.equal(renewEdgeReq.authorization, 'Bearer student-jwt-1');
  assert.equal(renewEdgeReq.body, JSON.stringify({refresh_token: 'student-rt-1'}));

  await client.from('my_student_session').select('*').maybeSingle();
  await client.storage.from('room-images').createSignedUrl('room-1.png', 3600);
  const postRenewRestReq = recordedRequests.find((req) =>
    req.url.includes('/rest/v1/my_student_session'),
  );
  const postRenewStorageReq = recordedRequests.find((req) =>
    req.url.includes('/storage/v1/object/sign/room-images/'),
  );
  assert.equal(postRenewRestReq?.authorization, 'Bearer student-jwt-2');
  assert.equal(postRenewStorageReq?.authorization, 'Bearer student-jwt-2');
});

test('clearing student token removes Realtime channels and strips student JWT from REST, Storage, and Realtime', async () => {
  recordedRequests.length = 0;
  const client = getStudentSupabase();
  await setStudentAccessToken('student-jwt-2');
  assert.equal(client.realtime.accessTokenValue, 'student-jwt-2');

  await setStudentAccessToken(null);
  await client.removeAllChannels();

  assert.equal(getStudentAccessToken(), null);
  assert.equal(client.realtime.accessTokenValue, SUPABASE_ANON_KEY);
  assert.equal(client.getChannels().length, 0);

  await client.from('my_student_session').select('*').maybeSingle();
  const afterClearReq = recordedRequests.find((req) =>
    req.url.includes('/rest/v1/my_student_session'),
  );
  assert.ok(afterClearReq);
  assert.notEqual(afterClearReq.authorization, 'Bearer student-jwt-2');
  assert.notEqual(afterClearReq.authorization, 'Bearer student-jwt-1');
});

test('controller deduplicates concurrent renewals and prevents stale renewal from resurrecting a cleared session', async () => {
  const tokenUpdates: Array<string | null> = [];
  let removeChannelsCalls = 0;
  let renewCallCount = 0;
  let resolvePendingRenew!: (value: typeof initialCred) => void;

  const initialCred = {
    accessToken: 'jwt-initial',
    refreshToken: 'rt-initial',
    tokenExpiresAt: 1000,
    sessionExpiresAt: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
    studentSessionId: 'ss-1',
    sessionId: 'sess-1',
    sessionStudentId: 'stud-1',
    displayName: 'Student 7',
  };
  const rotatedCred = {
    ...initialCred,
    accessToken: 'jwt-rotated',
    refreshToken: 'rt-rotated',
  };

  // Case 1: Concurrent renewNow calls deduplicate into a single server call
  const controller1 = createStudentCredentialController({
    isConfigured: () => true,
    setAccessToken: async (token) => {
      tokenUpdates.push(token);
    },
    removeAllRealtimeChannels: async () => {
      removeChannelsCalls += 1;
    },
    renewCredential: async (_current) => {
      renewCallCount += 1;
      const result = await new Promise<typeof initialCred>((resolve) => {
        resolvePendingRenew = resolve;
      });
      return result;
    },
  });

  controller1.activate(initialCred);
  const p1 = controller1.renewNow();
  const p2 = controller1.renewNow();
  assert.equal(renewCallCount, 1);

  resolvePendingRenew(rotatedCred);
  const [ok1, ok2] = await Promise.all([p1, p2]);
  assert.equal(ok1, true);
  assert.equal(ok2, true);
  assert.equal(controller1.getSnapshot().credential?.accessToken, 'jwt-rotated');
  assert.deepEqual([...tokenUpdates], ['jwt-initial', 'jwt-rotated']);

  // Case 2: Clear during in-flight renewal prevents stale token application
  tokenUpdates.length = 0;
  removeChannelsCalls = 0;
  let resolveStaleRenew!: (value: typeof initialCred) => void;

  const controller2 = createStudentCredentialController({
    isConfigured: () => true,
    setAccessToken: async (token) => {
      tokenUpdates.push(token);
    },
    removeAllRealtimeChannels: async () => {
      removeChannelsCalls += 1;
    },
    renewCredential: async (_current) => {
      const result = await new Promise<typeof initialCred>((resolve) => {
        resolveStaleRenew = resolve;
      });
      return result;
    },
  });

  controller2.activate(initialCred);
  const inFlight = controller2.renewNow();
  controller2.clear('Revoked by teacher');
  assert.equal(removeChannelsCalls, 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...tokenUpdates], [null]);

  resolveStaleRenew(rotatedCred);
  const renewedAfterClear = await inFlight;
  assert.equal(renewedAfterClear, false);
  assert.equal(controller2.getSnapshot().credential, null);
  assert.equal(controller2.getSnapshot().revokedReason, 'Revoked by teacher');
  assert.deepEqual([...tokenUpdates], [null]);

  // Case 3: Failed renewal clears credentials, sets reason, removes channels, and resets token
  tokenUpdates.length = 0;
  removeChannelsCalls = 0;
  const controller3 = createStudentCredentialController({
    isConfigured: () => true,
    setAccessToken: async (token) => {
      tokenUpdates.push(token);
    },
    removeAllRealtimeChannels: async () => {
      removeChannelsCalls += 1;
    },
    renewCredential: async () => {
      throw new Error('Student session is revoked or expired');
    },
  });

  controller3.activate(initialCred);
  const renewFailed = await controller3.renewNow();
  assert.equal(renewFailed, false);
  assert.equal(controller3.getSnapshot().credential, null);
  assert.equal(controller3.getSnapshot().revokedReason, 'Student session is revoked or expired');
  assert.equal(removeChannelsCalls, 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...tokenUpdates], ['jwt-initial', null]);
});


test('controller serializes an in-flight token update before a later clear', async () => {
  const calls: string[] = [];
  let releaseInitial!: () => void;
  const initialUpdate = new Promise<void>((resolve) => {
    releaseInitial = resolve;
  });
  const credential = {
    accessToken: 'jwt-initial',
    refreshToken: 'rt-initial',
    tokenExpiresAt: 1000,
    sessionExpiresAt: new Date(Date.now() + 20 * 60 * 1000).toISOString(),
    studentSessionId: 'ss-1',
    sessionId: 'sess-1',
    sessionStudentId: 'stud-1',
    displayName: 'Student 7',
  };

  const controller = createStudentCredentialController({
    isConfigured: () => true,
    setAccessToken: async (token) => {
      calls.push(`start:${token ?? 'null'}`);
      if (token === 'jwt-initial') await initialUpdate;
      calls.push(`end:${token ?? 'null'}`);
    },
    removeAllRealtimeChannels: async () => undefined,
    renewCredential: async (current) => current,
  });

  controller.activate(credential);
  await Promise.resolve();
  controller.clear('Session cleared');
  releaseInitial();
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(calls, [
    'start:jwt-initial',
    'end:jwt-initial',
    'start:null',
    'end:null',
  ]);
  assert.equal(controller.getSnapshot().credential, null);
});
