-- Identify temporary student identities by their explicit app_metadata marker.
-- The auth bootstrap trigger creates public.profiles rows for temporary users too,
-- so profiles presence must not be used to exclude them.

CREATE OR REPLACE FUNCTION app_private.current_active_student_session_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_claims jsonb;
  v_account_kind text;
  v_claim_student_session_id text;
  v_claim_session_student_id text;
  v_claim_session_id text;
  v_student_session_id uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN RETURN NULL; END IF;

  v_claims := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_account_kind := COALESCE(v_claims -> 'app_metadata' ->> 'account_kind', '');
  IF v_account_kind <> 'ephemeral_student' THEN RETURN NULL; END IF;

  v_claim_student_session_id := NULLIF(v_claims ->> 'student_session_id', '');
  v_claim_session_student_id := NULLIF(v_claims ->> 'session_student_id', '');
  v_claim_session_id := NULLIF(v_claims ->> 'session_id', '');

  SELECT ss.id INTO v_student_session_id
  FROM public.student_sessions ss
  JOIN public.game_sessions gs ON gs.id = ss.session_id
  WHERE ss.auth_user_id = v_uid
    AND ss.revoked_at IS NULL
    AND ss.expires_at > now()
    AND gs.ended_at IS NULL
    AND gs.status NOT IN ('completed', 'cancelled')
    AND (v_claim_student_session_id IS NULL OR v_claim_student_session_id = ss.id::text)
    AND (v_claim_session_student_id IS NULL OR v_claim_session_student_id = ss.session_student_id::text)
    AND (v_claim_session_id IS NULL OR v_claim_session_id = ss.session_id::text)
  LIMIT 1;

  RETURN v_student_session_id;
EXCEPTION WHEN others THEN RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.custom_access_token_hook(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_claims jsonb;
  v_account_kind text;
  v_ss record;
BEGIN
  v_claims := COALESCE(event -> 'claims', '{}'::jsonb);
  v_user_id := NULLIF(event ->> 'user_id', '')::uuid;
  v_claims := v_claims - 'session_student_id' - 'session_id' - 'student_session_id';
  v_account_kind := COALESCE(v_claims -> 'app_metadata' ->> 'account_kind', '');

  IF v_user_id IS NOT NULL AND v_account_kind = 'ephemeral_student' THEN
    SELECT ss.id AS student_session_id, ss.session_id, ss.session_student_id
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
    END IF;
  END IF;

  RETURN jsonb_build_object('claims', v_claims);
EXCEPTION WHEN others THEN
  RETURN jsonb_build_object(
    'claims',
    COALESCE(event -> 'claims', '{}'::jsonb) - 'session_student_id' - 'session_id' - 'student_session_id'
  );
END;
$$;
