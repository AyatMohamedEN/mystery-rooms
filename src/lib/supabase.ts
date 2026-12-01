import {createClient, type SupabaseClient} from '@supabase/supabase-js';

const env = (import.meta as {env?: Record<string, string | undefined>}).env;
const supabaseUrl = env?.VITE_SUPABASE_URL?.trim() ?? '';
const supabaseAnonKey = env?.VITE_SUPABASE_ANON_KEY?.trim() ?? '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

let cachedTeacherClient: SupabaseClient | null = null;
let cachedStudentClient: SupabaseClient | null = null;

function requireConfigured(): void {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Supabase client environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY) are not configured yet.',
    );
  }
}

/**
 * Teacher Supabase client (uses standard Supabase Auth session handling).
 * Never stores or accesses a service-role key.
 */
export function getTeacherSupabase(): SupabaseClient {
  requireConfigured();
  if (!cachedTeacherClient) {
    cachedTeacherClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        storageKey: 'mystery-rooms-teacher-auth',
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedTeacherClient;
}

/**
 * Student Supabase client (strictly in-memory only; never persists tokens to localStorage/sessionStorage).
 */
export function getStudentSupabase(): SupabaseClient {
  requireConfigured();
  if (!cachedStudentClient) {
    cachedStudentClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedStudentClient;
}

/**
 * Student identities use short-lived server-issued JWTs and an explicit
 * refresh flow. Set the PostgREST bearer directly instead of creating a
 * GoTrue browser session, which is unnecessary for REST/Realtime access.
 */
export function setStudentAccessToken(accessToken: string | null): void {
  const client = getStudentSupabase();
  client.rest.setAuth(accessToken ?? supabaseAnonKey);
  if (accessToken) {
    void client.realtime.setAuth(accessToken).catch(() => undefined);
  } else {
    void client.realtime.setAuth().catch(() => undefined);
  }
}

export async function invokeEdgeFunction<TResponse>(
  functionName: string,
  body: Record<string, unknown>,
  accessToken?: string,
): Promise<TResponse> {
  requireConfigured();

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: supabaseAnonKey,
    Authorization: `Bearer ${accessToken ?? supabaseAnonKey}`,
  };

  const response = await fetch(`${supabaseUrl}/functions/v1/${functionName}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  const payload = (await response.json().catch(() => ({}))) as TResponse & {
    error?: string;
  };

  if (!response.ok) {
    throw new Error(payload?.error || `Request to ${functionName} failed (${response.status})`);
  }

  return payload;
}
