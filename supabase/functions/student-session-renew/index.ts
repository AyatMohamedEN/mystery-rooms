import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import {
  authenticateEphemeralStudent,
  createSupabaseAdmin,
  createSupabaseAnon,
} from '../_shared/supabase.ts';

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
