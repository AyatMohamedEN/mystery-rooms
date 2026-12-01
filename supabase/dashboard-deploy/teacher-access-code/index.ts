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
// Ambiguity-free 32-character alphabet (omits 0/O and 1/I/L).
// Final production alphabet and numeric rate limits remain configurable until owner sign-off.
const ACCESS_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ACCESS_CODE_LENGTH = 8;

const CODE_PBKDF2_ITERATIONS = 100_000;
const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getAccessCodePepper(): string {
  const pepper = Deno.env.get('ACCESS_CODE_PEPPER')?.trim();
  if (!pepper || pepper.length < 16) {
    throw new Error('Server secret ACCESS_CODE_PEPPER must be configured (min 16 characters)');
  }
  return pepper;
}

function generateSharedAccessCode(): string {
  const alphabetLen = ACCESS_CODE_ALPHABET.length; // 32
  const maxValidByte = Math.floor(256 / alphabetLen) * alphabetLen; // 256 (exact multiple)
  const chars: string[] = [];
  const buf = new Uint8Array(16);

  while (chars.length < ACCESS_CODE_LENGTH) {
    crypto.getRandomValues(buf);
    for (const byte of buf) {
      if (byte < maxValidByte) {
        chars.push(ACCESS_CODE_ALPHABET[byte % alphabetLen]);
        if (chars.length === ACCESS_CODE_LENGTH) {
          break;
        }
      }
    }
  }

  return chars.join('');
}

async function hmacSha256(keyString: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(keyString),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return new Uint8Array(sig);
}

async function hashSharedAccessCode(normalizedCode: string): Promise<string> {
  const pepper = getAccessCodePepper();
  const salt = await hmacSha256(pepper, `mystery-rooms-code-v1:${normalizedCode}`);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(normalizedCode),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: CODE_PBKDF2_ITERATIONS,
    },
    keyMaterial,
    256,
  );
  return `v1$pbkdf2-sha256$${CODE_PBKDF2_ITERATIONS}$${toHex(new Uint8Array(derived))}`;
}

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

// --- Original handler from supabase/functions/teacher-access-code/index.ts ---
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

    if (!body || !isUuid(body.session_id)) {
      return jsonResponse(req, { error: 'Valid session_id is required' }, 400);
    }

    const action = body.action ?? 'issue';

    if (action === 'issue') {
      // Ensure teacher profile exists if provisioned before trigger
      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('id')
        .eq('id', auth.user.id)
        .maybeSingle();

      if (!profile) {
        return jsonResponse(req, { error: 'Teacher profile not found' }, 403);
      }

      const plaintextCode = generateSharedAccessCode();
      const codeHash = await hashSharedAccessCode(plaintextCode);

      const { data, error } = await supabaseAdmin
        .schema('app_private')
        .rpc('store_session_access_code', {
          p_session_id: body.session_id,
          p_teacher_id: auth.user.id,
          p_code_hash: codeHash,
        });

      if (error || !data || data.length === 0) {
        return jsonResponse(
          req,
          { error: error?.message ?? 'Unable to issue session access code' },
          403,
        );
      }

      const row = Array.isArray(data) ? data[0] : data;
      return jsonResponse(req, {
        access_code_id: row.access_code_id,
        expires_at: row.expires_at,
        code: plaintextCode,
      });
    }

    if (action === 'revoke') {
      const { data: gs } = await supabaseAdmin
        .from('game_sessions')
        .select('id, teacher_id')
        .eq('id', body.session_id)
        .maybeSingle();

      if (!gs || gs.teacher_id !== auth.user.id) {
        return jsonResponse(req, { error: 'Only the owning teacher can revoke codes' }, 403);
      }

      const { data: revokedRows, error } = await supabaseAdmin
        .from('session_access_codes')
        .update({ revoked_at: new Date().toISOString() })
        .eq('session_id', body.session_id)
        .is('revoked_at', null)
        .select('id');

      if (error) {
        return jsonResponse(req, { error: 'Unable to revoke session access code' }, 400);
      }

      if (Array.isArray(revokedRows) && revokedRows.length > 0) {
        await supabaseAdmin.from('game_events').insert({
          session_id: body.session_id,
          event_type: 'session_code_revoked',
          actor_teacher_id: auth.user.id,
          visibility: 'teacher',
          payload: {
            session_id: body.session_id,
            access_code_id: revokedRows[0].id,
          },
        });
      }

      return jsonResponse(req, { revoked: true });
    }

    return jsonResponse(req, { error: 'Unsupported action' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse(req, { error: message }, 500);
  }
});
