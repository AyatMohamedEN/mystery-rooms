import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';

// --- Inlined from supabase/functions/_shared/cors.ts ---
function isAllowedOrigin(origin: string): boolean {
  const configured = Deno.env.get('ALLOWED_ORIGINS') ?? Deno.env.get('APP_URL') ?? '';
  const allowlist = configured
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (allowlist.includes(origin)) {
    return true;
  }

  try {
    const parsed = new URL(origin);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app')) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const fallbackOrigin = Deno.env.get('APP_URL')?.trim() || 'http://localhost:3000';
  const allowOrigin = origin && isAllowedOrigin(origin) ? origin : fallbackOrigin;

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...getCorsHeaders(req),
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

// --- Inlined from supabase/functions/_shared/supabase.ts ---
function requireEnv(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) {
    throw new Error(`Missing required server environment variable: ${name}`);
  }
  return value;
}

function createSupabaseAdmin(): SupabaseClient {
  return createClient(requireEnv('SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function createSupabaseAnon(): SupabaseClient {
  return createClient(requireEnv('SUPABASE_URL'), requireEnv('SUPABASE_ANON_KEY'), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization') ?? req.headers.get('Authorization') ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token || null;
}

async function authenticateEphemeralStudent(
  req: Request,
  supabaseAdmin: SupabaseClient,
): Promise<{ user: User; token: string } | null> {
  const token = extractBearerToken(req);
  if (!token) {
    return null;
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) {
    return null;
  }

  const user = data.user;
  if (user.app_metadata?.account_kind !== 'ephemeral_student') {
    return null;
  }

  return { user, token };
}

// --- Original handler from supabase/functions/student-session-renew/index.ts ---
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseAdmin = createSupabaseAdmin();
    const supabaseAnon = createSupabaseAnon();

    const auth = await authenticateEphemeralStudent(req, supabaseAdmin);
    if (!auth) {
      return jsonResponse(req, { error: 'Valid student session required' }, 401);
    }

    const body = (await req.json().catch(() => null)) as {
      refresh_token?: string;
    } | null;

    if (!body?.refresh_token || typeof body.refresh_token !== 'string') {
      return jsonResponse(req, { error: 'refresh_token is required' }, 400);
    }

    const { data: renewedData, error: renewErr } = await supabaseAdmin
      .schema('app_private')
      .rpc('renew_student_session_for_user', {
        p_auth_user_id: auth.user.id,
      });

    const renewed = Array.isArray(renewedData) ? renewedData[0] : renewedData;
    if (renewErr || !renewed) {
      // Session was revoked, expired, or classroom closed; delete ephemeral auth user immediately.
      await supabaseAdmin.auth.admin.deleteUser(auth.user.id).catch(() => undefined);
      return jsonResponse(req, { error: 'Student session is revoked or expired' }, 401);
    }

    const { data: refreshed, error: refreshErr } = await supabaseAnon.auth.refreshSession({
      refresh_token: body.refresh_token,
    });

    if (refreshErr || !refreshed?.session) {
      return jsonResponse(req, { error: 'Unable to refresh student session token' }, 401);
    }

    return jsonResponse(req, {
      session: {
        access_token: refreshed.session.access_token,
        refresh_token: refreshed.session.refresh_token,
        expires_at: refreshed.session.expires_at,
      },
      student_session_id: renewed.student_session_id,
      session_id: renewed.session_id,
      session_student_id: renewed.session_student_id,
      session_expires_at: renewed.session_expires_at,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse(req, { error: message }, 500);
  }
});
