import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import {
  generateSharedAccessCode,
  hashSharedAccessCode,
  isUuid,
} from '../_shared/crypto.ts';
import { authenticateTeacher, createSupabaseAdmin } from '../_shared/supabase.ts';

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
