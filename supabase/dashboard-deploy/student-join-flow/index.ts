import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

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

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function getAccessCodePepper(): string {
  const pepper = Deno.env.get('ACCESS_CODE_PEPPER')?.trim();
  if (!pepper || pepper.length < 16) {
    throw new Error('Server secret ACCESS_CODE_PEPPER must be configured (min 16 characters)');
  }
  return pepper;
}

function normalizeSharedAccessCode(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().toUpperCase();
  if (normalized.length !== ACCESS_CODE_LENGTH) {
    return null;
  }
  for (const ch of normalized) {
    if (!ACCESS_CODE_ALPHABET.includes(ch)) {
      return null;
    }
  }
  return normalized;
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

function generateClaimSecret(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

async function hashClaimSecret(claimSecret: string): Promise<string> {
  const pepper = getAccessCodePepper();
  const mac = await hmacSha256(pepper, `mystery-rooms-claim-v1:${claimSecret}`);
  return `v1$hmac-sha256$${toHex(mac)}`;
}

async function hashClientIp(req: Request): Promise<string> {
  const pepper = getAccessCodePepper();
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const realIp = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? forwarded ?? 'unknown';
  const mac = await hmacSha256(pepper, `mystery-rooms-ip-v1:${realIp}`);
  return toHex(mac).slice(0, 32);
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

// --- Original handler from supabase/functions/student-join-flow/index.ts ---
// Configurable rate-limit thresholds (test/default values; production thresholds remain OPEN for owner confirmation)
const VERIFY_MAX_ATTEMPTS = Number(Deno.env.get('RATE_LIMIT_VERIFY_MAX') ?? '15');
const VERIFY_WINDOW_SECONDS = Number(Deno.env.get('RATE_LIMIT_VERIFY_WINDOW_SEC') ?? '300');
const VERIFY_BLOCK_SECONDS = Number(Deno.env.get('RATE_LIMIT_VERIFY_BLOCK_SEC') ?? '300');

const JOIN_REQ_IP_MAX = Number(Deno.env.get('RATE_LIMIT_JOIN_IP_MAX') ?? '20');
const JOIN_REQ_STUDENT_MAX = Number(Deno.env.get('RATE_LIMIT_JOIN_STUDENT_MAX') ?? '5');
const JOIN_REQ_WINDOW_SECONDS = Number(Deno.env.get('RATE_LIMIT_JOIN_WINDOW_SEC') ?? '300');
const JOIN_REQ_BLOCK_SECONDS = Number(Deno.env.get('RATE_LIMIT_JOIN_BLOCK_SEC') ?? '300');

const GENERIC_CODE_ERROR = 'Unable to verify session code. Check the 8-character code and try again.';

async function checkRateLimit(
  supabaseAdmin: ReturnType<typeof createSupabaseAdmin>,
  bucketKey: string,
  maxAttempts: number,
  windowSeconds: number,
  blockSeconds: number,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .schema('app_private')
    .rpc('check_and_increment_rate_limit', {
      p_bucket_key: bucketKey,
      p_max_attempts: maxAttempts,
      p_window_seconds: windowSeconds,
      p_block_seconds: blockSeconds,
    });

  if (error) {
    return false;
  }
  return Boolean(data);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseAdmin = createSupabaseAdmin();
    const ipHash = await hashClientIp(req);
    const body = (await req.json().catch(() => null)) as {
      action?: string;
      code?: string;
      session_student_id?: string;
      request_id?: string;
      claim_secret?: string;
    } | null;

    const action = body?.action;

    if (action === 'verify_code') {
      const allowedAll = await checkRateLimit(
        supabaseAdmin,
        `verify_all:ip:${ipHash}`,
        VERIFY_MAX_ATTEMPTS * 2,
        VERIFY_WINDOW_SECONDS,
        VERIFY_BLOCK_SECONDS,
      );
      if (!allowedAll) {
        return jsonResponse(req, { error: 'Too many attempts. Please wait a few minutes and try again.' }, 429);
      }

      const normalizedCode = normalizeSharedAccessCode(body?.code);
      if (!normalizedCode) {
        await checkRateLimit(
          supabaseAdmin,
          `verify_fail:ip:${ipHash}`,
          VERIFY_MAX_ATTEMPTS,
          VERIFY_WINDOW_SECONDS,
          VERIFY_BLOCK_SECONDS,
        );
        return jsonResponse(req, { error: GENERIC_CODE_ERROR }, 400);
      }

      const codeHash = await hashSharedAccessCode(normalizedCode);
      const { data, error } = await supabaseAdmin
        .schema('app_private')
        .rpc('verify_shared_access_code', { p_code_hash: codeHash });

      const row = Array.isArray(data) ? data[0] : data;
      if (error || !row) {
        const failAllowed = await checkRateLimit(
          supabaseAdmin,
          `verify_fail:ip:${ipHash}`,
          VERIFY_MAX_ATTEMPTS,
          VERIFY_WINDOW_SECONDS,
          VERIFY_BLOCK_SECONDS,
        );
        if (!failAllowed) {
          return jsonResponse(req, { error: 'Too many failed code attempts. Please wait before trying again.' }, 429);
        }
        return jsonResponse(req, { error: GENERIC_CODE_ERROR }, 400);
      }

      return jsonResponse(req, {
        session_id: row.session_id,
        session_title: row.session_title,
        waiting_list: row.waiting_list ?? [],
      });
    }

    if (action === 'request_join') {
      const ipAllowed = await checkRateLimit(
        supabaseAdmin,
        `join_req:ip:${ipHash}`,
        JOIN_REQ_IP_MAX,
        JOIN_REQ_WINDOW_SECONDS,
        JOIN_REQ_BLOCK_SECONDS,
      );
      if (!ipAllowed) {
        return jsonResponse(req, { error: 'Too many join requests. Please wait before trying again.' }, 429);
      }

      const normalizedCode = normalizeSharedAccessCode(body?.code);
      if (!normalizedCode || !isUuid(body?.session_student_id)) {
        return jsonResponse(req, { error: GENERIC_CODE_ERROR }, 400);
      }

      const studentAllowed = await checkRateLimit(
        supabaseAdmin,
        `join_req:student:${body.session_student_id}`,
        JOIN_REQ_STUDENT_MAX,
        JOIN_REQ_WINDOW_SECONDS,
        JOIN_REQ_BLOCK_SECONDS,
      );
      if (!studentAllowed) {
        return jsonResponse(req, { error: 'Too many join requests for this name. Please wait before trying again.' }, 429);
      }

      const codeHash = await hashSharedAccessCode(normalizedCode);
      const claimSecret = generateClaimSecret();
      const claimSecretHash = await hashClaimSecret(claimSecret);

      const { data, error } = await supabaseAdmin
        .schema('app_private')
        .rpc('create_join_request', {
          p_code_hash: codeHash,
          p_session_student_id: body.session_student_id,
          p_claim_secret_hash: claimSecretHash,
        });

      const row = Array.isArray(data) ? data[0] : data;
      if (error || !row) {
        return jsonResponse(req, { error: GENERIC_CODE_ERROR }, 400);
      }

      return jsonResponse(req, {
        request_id: row.request_id,
        session_id: row.session_id,
        expires_at: row.expires_at,
        claim_secret: claimSecret,
      });
    }

    if (action === 'poll_status') {
      if (!isUuid(body?.request_id) || typeof body?.claim_secret !== 'string' || body.claim_secret.length < 16) {
        return jsonResponse(req, { error: 'Invalid join request credentials' }, 400);
      }

      const claimSecretHash = await hashClaimSecret(body.claim_secret);
      const { data, error } = await supabaseAdmin
        .schema('app_private')
        .rpc('poll_join_request_status', {
          p_request_id: body.request_id,
          p_claim_secret_hash: claimSecretHash,
        });

      const row = Array.isArray(data) ? data[0] : data;
      if (error || !row) {
        return jsonResponse(req, { error: 'Join request not found' }, 404);
      }

      return jsonResponse(req, {
        status: row.status,
        session_id: row.session_id,
        expires_at: row.expires_at,
      });
    }

    return jsonResponse(req, { error: 'Unsupported action' }, 400);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse(req, { error: message }, 500);
  }
});
