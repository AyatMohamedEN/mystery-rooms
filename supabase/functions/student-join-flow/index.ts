import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import {
  generateClaimSecret,
  hashClaimSecret,
  hashClientIp,
  hashSharedAccessCode,
  isUuid,
  normalizeSharedAccessCode,
} from '../_shared/crypto.ts';
import { createSupabaseAdmin } from '../_shared/supabase.ts';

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
