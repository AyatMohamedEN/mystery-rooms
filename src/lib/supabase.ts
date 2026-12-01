import {createClient, type SupabaseClient} from '@supabase/supabase-js';

const env = (import.meta as {env?: Record<string, string | undefined>}).env;
const processEnv =
  typeof process !== 'undefined'
    ? (process as {env?: Record<string, string | undefined>}).env
    : undefined;
const supabaseUrl = (env?.VITE_SUPABASE_URL ?? processEnv?.VITE_SUPABASE_URL ?? '').trim();
const supabaseAnonKey = (
  env?.VITE_SUPABASE_ANON_KEY ??
  processEnv?.VITE_SUPABASE_ANON_KEY ??
  ''
).trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

let cachedTeacherClient: SupabaseClient | null = null;
let cachedStudentClient: SupabaseClient | null = null;
let activeStudentAccessToken: string | null = null;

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
 * Uses the supported SupabaseClient `accessToken` callback so PostgREST, Storage, Functions,
 * and Realtime all authenticate with the short-lived server-issued student JWT without invoking GoTrue setSession().
 */
export function getStudentSupabase(): SupabaseClient {
  requireConfigured();
  if (!cachedStudentClient) {
    cachedStudentClient = createClient(supabaseUrl, supabaseAnonKey, {
      accessToken: async () => activeStudentAccessToken,
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedStudentClient;
}

export function getStudentAccessToken(): string | null {
  return activeStudentAccessToken;
}

/**
 * Installs or clears the student's short-lived server-issued JWT in memory and
 * synchronizes Realtime channel authorization immediately.
 */
export async function setStudentAccessToken(accessToken: string | null): Promise<void> {
  const normalized = accessToken && accessToken.trim() ? accessToken : null;
  activeStudentAccessToken = normalized;
  if (!isSupabaseConfigured) {
    return;
  }
  const client = getStudentSupabase();
  await client.realtime.setAuth(normalized);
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
