CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_claims jsonb;
  v_account_kind text;
  v_ss record;
  v_auth_session_id text;
BEGIN
  v_claims := COALESCE(event -> 'claims', '{}'::jsonb);
  v_user_id := NULLIF(event ->> 'user_id', '')::uuid;
  v_account_kind := COALESCE(v_claims -> 'app_metadata' ->> 'account_kind', '');

  -- Remove only application-specific student claims by default.
  -- GoTrue's own session_id must remain intact for teacher/regular accounts.
  v_claims := v_claims - 'session_student_id' - 'student_session_id';

  IF v_user_id IS NOT NULL AND v_account_kind = 'ephemeral_student' THEN
    -- Keep the GoTrue session id as a schema-safe fallback, but replace it
    -- with the active game session id only after validating the student session.
    v_auth_session_id := v_claims ->> 'session_id';
    v_claims := v_claims - 'session_id';

    SELECT
      ss.id AS student_session_id,
      ss.session_id,
      ss.session_student_id
    INTO v_ss
    FROM public.student_sessions ss
    JOIN public.game_sessions gs ON gs.id = ss.session_id
    WHERE ss.auth_user_id = v_user_id
      AND ss.revoked_at IS NULL
      AND ss.expires_at > now()
      AND gs.ended_at IS NULL
      AND gs.status NOT IN ('completed', 'cancelled')
    LIMIT 1;

    IF FOUND THEN
      v_claims := v_claims || jsonb_build_object(
        'session_student_id', v_ss.session_student_id::text,
        'session_id', v_ss.session_id::text,
        'student_session_id', v_ss.student_session_id::text
      );
    ELSIF v_auth_session_id IS NOT NULL THEN
      -- No active game session: preserve the GoTrue id so Auth can issue
      -- the token, while omitting all student authorization claims (fail closed).
      v_claims := v_claims || jsonb_build_object('session_id', v_auth_session_id);
    END IF;
  END IF;

  RETURN jsonb_build_object('claims', v_claims);
EXCEPTION
  WHEN others THEN
    -- Return only GoTrue's original claims on hook failure. In particular,
    -- do not manufacture or retain student authorization claims.
    RETURN jsonb_build_object(
      'claims',
      COALESCE(event -> 'claims', '{}'::jsonb)
        - 'session_student_id'
        - 'student_session_id'
    );
END;
$function$;
