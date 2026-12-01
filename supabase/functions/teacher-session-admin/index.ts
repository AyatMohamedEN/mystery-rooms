import { getCorsHeaders, jsonResponse } from '../_shared/cors.ts';
import { isUuid } from '../_shared/crypto.ts';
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
