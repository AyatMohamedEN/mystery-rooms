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

function createSupabaseAnon(): SupabaseClient {
  return createClient(requireEnv('SUPABASE_URL'), requireEnv('SUPABASE_ANON_KEY'), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

// --- Original handler from supabase/functions/student-claim-join/index.ts ---
const CLAIM_MAX_ATTEMPTS = Number(Deno.env.get('RATE_LIMIT_CLAIM_MAX') ?? '15');
const CLAIM_WINDOW_SECONDS = Number(Deno.env.get('RATE_LIMIT_CLAIM_WINDOW_SEC') ?? '300');
const CLAIM_BLOCK_SECONDS = Number(Deno.env.get('RATE_LIMIT_CLAIM_BLOCK_SEC') ?? '300');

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
    const ipHash = await hashClientIp(req);

    const body = (await req.json().catch(() => null)) as {
      request_id?: string;
      claim_secret?: string;
    } | null;

    if (!isUuid(body?.request_id) || typeof body?.claim_secret !== 'string' || body.claim_secret.length < 16) {
      return jsonResponse(req, { error: 'Valid request_id and claim_secret are required' }, 400);
    }

    const { data: ipAllowed } = await supabaseAdmin
      .schema('app_private')
      .rpc('check_and_increment_rate_limit', {
        p_bucket_key: `claim:ip:${ipHash}`,
        p_max_attempts: CLAIM_MAX_ATTEMPTS,
        p_window_seconds: CLAIM_WINDOW_SECONDS,
        p_block_seconds: CLAIM_BLOCK_SECONDS,
      });

    if (!ipAllowed) {
      return jsonResponse(req, { error: 'Too many claim attempts. Please wait before trying again.' }, 429);
    }

    const claimSecretHash = await hashClaimSecret(body.claim_secret);

    const { data: prepData, error: prepErr } = await supabaseAdmin
      .schema('app_private')
      .rpc('prepare_approved_claim', {
        p_request_id: body.request_id,
        p_claim_secret_hash: claimSecretHash,
      });

    const prep = Array.isArray(prepData) ? prepData[0] : prepData;
    if (prepErr || !prep) {
      return jsonResponse(req, { error: prepErr?.message ?? 'Join request is not ready to claim' }, 403);
    }

    // Create an ephemeral single-session Supabase Auth identity (no student PII, deleted on revoke/close).
    // GoTrue signs the JWT natively (compatible with ES256/RS256/HS256) and triggers custom_access_token_hook.
    const ephemeralEmail = `student-${crypto.randomUUID()}@ephemeral.mystery-rooms.invalid`;
    const { data: userCreated, error: userCreateErr } = await supabaseAdmin.auth.admin.createUser({
      email: ephemeralEmail,
      email_confirm: true,
      app_metadata: {
        account_kind: 'ephemeral_student',
      },
      user_metadata: {
        display_name: prep.display_name,
      },
    });

    if (userCreateErr || !userCreated?.user) {
      return jsonResponse(req, { error: 'Unable to provision student session identity' }, 500);
    }

    const ephemeralUserId = userCreated.user.id;

    try {
      const { data: finalizedData, error: finErr } = await supabaseAdmin
        .schema('app_private')
        .rpc('finalize_claimed_student_session', {
          p_request_id: body.request_id,
          p_claim_secret_hash: claimSecretHash,
          p_auth_user_id: ephemeralUserId,
        });

      const finalized = Array.isArray(finalizedData) ? finalizedData[0] : finalizedData;
      if (finErr || !finalized) {
        throw new Error(finErr?.message ?? 'Unable to bind approved student session');
      }

      const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: ephemeralEmail,
      });

      const tokenHash = linkData?.properties?.hashed_token;
      if (linkErr || !tokenHash) {
        throw new Error(linkErr?.message ?? 'Unable to mint student session token');
      }

      const { data: otpData, error: otpErr } = await supabaseAnon.auth.verifyOtp({
        token_hash: tokenHash,
        type: 'magiclink',
      });

      if (otpErr || !otpData?.session) {
        throw new Error(otpErr?.message ?? 'Unable to verify student session token');
      }

      // Opportunistically clean up any previously revoked ephemeral auth users for this session
      const { data: revokedUsers } = await supabaseAdmin
        .schema('app_private')
        .rpc('list_revoked_ephemeral_auth_users', {
          p_session_id: finalized.session_id,
        });

      if (Array.isArray(revokedUsers)) {
        for (const item of revokedUsers) {
          if (item?.auth_user_id && item.auth_user_id !== ephemeralUserId) {
            await supabaseAdmin.auth.admin.deleteUser(item.auth_user_id).catch(() => undefined);
          }
        }
      }

      return jsonResponse(req, {
        session: {
          access_token: otpData.session.access_token,
          refresh_token: otpData.session.refresh_token,
          expires_at: otpData.session.expires_at,
        },
        student_session_id: finalized.student_session_id,
        session_id: finalized.session_id,
        session_student_id: finalized.session_student_id,
        display_name: prep.display_name,
        session_expires_at: finalized.session_expires_at,
      });
    } catch (innerErr) {
      await supabaseAdmin.auth.admin.deleteUser(ephemeralUserId).catch(() => undefined);
      const message = innerErr instanceof Error ? innerErr.message : 'Unable to complete student claim';
      return jsonResponse(req, { error: message }, 403);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse(req, { error: message }, 500);
  }
});
