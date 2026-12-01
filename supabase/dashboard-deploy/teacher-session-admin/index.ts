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

// --- Inlined from supabase/functions/_shared/crypto.ts ---
function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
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

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.get('authorization') ?? req.headers.get('Authorization') ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token || null;
}

async function authenticateTeacher(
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
  if (user.is_anonymous || user.app_metadata?.account_kind === 'ephemeral_student') {
    return null;
  }

  return { user, token };
}

// --- Original handler from supabase/functions/teacher-session-admin/index.ts ---
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseAdmin = createSupabaseAdmin();
    const auth = await authenticateTeacher(req, supabaseAdmin);
    if (!auth) {
      return jsonResponse(req, { error: 'Teacher authentication required' }, 401);
    }

    const body = (await req.json().catch(() => null)) as {
      action?: string;
      session_id?: string;
    } | null;

    if (body?.action === 'cleanup_revoked_students') {
      if (body.session_id && !isUuid(body.session_id)) {
        return jsonResponse(req, { error: 'Invalid session_id' }, 400);
      }

      if (body.session_id) {
        const { data: gs } = await supabaseAdmin
          .from('game_sessions')
          .select('id, teacher_id')
          .eq('id', body.session_id)
          .maybeSingle();

        if (!gs || gs.teacher_id !== auth.user.id) {
          return jsonResponse(req, { error: 'Only the owning teacher can clean up session auth state' }, 403);
        }
      }

      const { data: rows } = await supabaseAdmin
        .schema('app_private')
        .rpc('list_revoked_ephemeral_auth_users', {
          p_session_id: body.session_id ?? null,
        });

      let cleaned = 0;
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.auth_user_id) {
            const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(row.auth_user_id);
            if (!delErr) {
              cleaned += 1;
            }
          }
        }
      }

      return jsonResponse(req, { cleaned });
    }

    return jsonResponse(req, { error: 'Unsupported action' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse(req, { error: message }, 500);
  }
});
