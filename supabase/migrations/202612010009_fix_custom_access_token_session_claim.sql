-- Phase 3 corrective migration 0009:
-- Preserve Supabase's reserved Auth session_id claim and use game_session_id
-- for the Mystery Rooms game session identifier.
--
-- Forward-only correction. Migrations 0001-0008 remain unchanged.

BEGIN;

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
  v_claim_student_session_id text;
  v_claim_session_student_id text;
  v_claim_game_session_id text;
  v_student_session_id uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  v_claims := COALESCE(
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb,
    '{}'::jsonb
  );

  v_claim_student_session_id := NULLIF(v_claims ->> 'student_session_id', '');
  v_claim_session_student_id := NULLIF(v_claims ->> 'session_student_id', '');
  v_claim_game_session_id := NULLIF(v_claims ->> 'game_session_id', '');

  SELECT ss.id
  INTO v_student_session_id
  FROM public.student_sessions ss
  JOIN public.game_sessions gs ON gs.id = ss.session_id
  WHERE ss.auth_user_id = v_uid
    AND ss.revoked_at IS NULL
    AND ss.expires_at > now()
    AND gs.ended_at IS NULL
    AND gs.status NOT IN ('completed', 'cancelled')
    AND NOT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = v_uid
    )
    AND (
      v_claim_student_session_id IS NULL
      OR v_claim_student_session_id = ss.id::text
    )
    AND (
      v_claim_session_student_id IS NULL
      OR v_claim_session_student_id = ss.session_student_id::text
    )
    AND (
      v_claim_game_session_id IS NULL
      OR v_claim_game_session_id = ss.session_id::text
    )
  LIMIT 1;

  RETURN v_student_session_id;
EXCEPTION
  WHEN others THEN
    RETURN NULL;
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
  v_ss record;
BEGIN
  v_claims := COALESCE(event -> 'claims', '{}'::jsonb);
  v_user_id := NULLIF(event ->> 'user_id', '')::uuid;

  -- Remove only application-owned claims. Supabase's built-in session_id
  -- is required for Auth token issuance and must remain untouched.
  v_claims := v_claims
    - 'session_student_id'
    - 'game_session_id'
    - 'student_session_id';

  IF v_user_id IS NOT NULL THEN
    SELECT
      ss.id AS student_session_id,
      ss.session_id AS game_session_id,
      ss.session_student_id
    INTO v_ss
    FROM public.student_sessions ss
    JOIN public.game_sessions gs ON gs.id = ss.session_id
    WHERE ss.auth_user_id = v_user_id
      AND ss.revoked_at IS NULL
      AND ss.expires_at > now()
      AND gs.ended_at IS NULL
      AND gs.status NOT IN ('completed', 'cancelled')
      AND NOT EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = v_user_id
      )
    LIMIT 1;

    IF FOUND THEN
      v_claims := v_claims || jsonb_build_object(
        'session_student_id', v_ss.session_student_id::text,
        'game_session_id', v_ss.game_session_id::text,
        'student_session_id', v_ss.student_session_id::text
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('claims', v_claims);
EXCEPTION
  WHEN others THEN
    -- Fail closed for app-specific student claims while preserving all
    -- original Supabase claims, including the required Auth session_id.
    RETURN jsonb_build_object(
      'claims',
      COALESCE(event -> 'claims', '{}'::jsonb)
        - 'session_student_id'
        - 'game_session_id'
        - 'student_session_id'
    );
END;
$$;

-- CREATE OR REPLACE preserves existing ownership and ACLs. Reassert the
-- intended hook privilege boundary explicitly for clarity and safety.
REVOKE ALL ON FUNCTION public.custom_access_token_hook(jsonb)
  FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin'
  ) THEN
    GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb)
      TO supabase_auth_admin;
  END IF;
END;
$$;

COMMIT;
