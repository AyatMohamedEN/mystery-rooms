-- Phase 3 Forward Migration 0008: Auth Predicates, Custom Access Token Hook, Views,
-- RLS Policies, Realtime Updates, and Phase 3 Trusted Functions
-- Rules version: 2 (aligned with project-docs/DATABASE_SCHEMA_0600987a.md & SECURITY_RULES_18d2b242.md)

-- 1. Update credential helper predicates (signing-key agnostic + immediate DB revocation)

-- Teacher identity: rejects ephemeral student sessions and anonymous users
CREATE OR REPLACE FUNCTION app_private.current_teacher_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_claims jsonb;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  v_claims := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);

  IF COALESCE(v_claims -> 'app_metadata' ->> 'account_kind', '') = 'ephemeral_student' THEN
    RETURN NULL;
  END IF;

  IF COALESCE((v_claims ->> 'is_anonymous')::boolean, false) THEN
    RETURN NULL;
  END IF;

  RETURN v_uid;
EXCEPTION
  WHEN others THEN
    RETURN NULL;
END;
$$;

-- Active student session lookup: requires unrevoked, unexpired student_sessions row
-- linked to an open game_sessions row, bound strictly to auth.uid() (and matching any
-- custom claims emitted by custom_access_token_hook when present).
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
  v_claim_session_id text;
  v_student_session_id uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  v_claims := COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb);
  v_claim_student_session_id := NULLIF(v_claims ->> 'student_session_id', '');
  v_claim_session_student_id := NULLIF(v_claims ->> 'session_student_id', '');
  v_claim_session_id := NULLIF(v_claims ->> 'session_id', '');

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
    AND (v_claim_student_session_id IS NULL OR v_claim_student_session_id = ss.id::text)
    AND (v_claim_session_student_id IS NULL OR v_claim_session_student_id = ss.session_student_id::text)
    AND (v_claim_session_id IS NULL OR v_claim_session_id = ss.session_id::text)
  LIMIT 1;

  RETURN v_student_session_id;
EXCEPTION
  WHEN others THEN
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.current_session_student_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ss.session_student_id
  FROM public.student_sessions ss
  WHERE ss.id = app_private.current_active_student_session_id();
$$;

CREATE OR REPLACE FUNCTION app_private.current_student_session_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ss.session_id
  FROM public.student_sessions ss
  WHERE ss.id = app_private.current_active_student_session_id();
$$;

-- 2. Supabase Custom Access Token Hook (compatible with ES256, RS256, and HS256 signing keys)
-- Enable in Supabase Dashboard -> Authentication -> Hooks -> Customize Access Token Claims -> public.custom_access_token_hook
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

  -- Strip any pre-existing student claims first (fail closed)
  v_claims := v_claims - 'session_student_id' - 'session_id' - 'student_session_id';

  IF v_user_id IS NOT NULL THEN
    SELECT ss.id AS student_session_id, ss.session_id, ss.session_student_id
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
        'session_id', v_ss.session_id::text,
        'student_session_id', v_ss.student_session_id::text
      );
    END IF;
  END IF;

  RETURN jsonb_build_object('claims', v_claims);
EXCEPTION
  WHEN others THEN
    RETURN jsonb_build_object(
      'claims',
      COALESCE(event -> 'claims', '{}'::jsonb) - 'session_student_id' - 'session_id' - 'student_session_id'
    );
END;
$$;

REVOKE ALL ON FUNCTION public.custom_access_token_hook(jsonb) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
    GRANT EXECUTE ON FUNCTION public.custom_access_token_hook(jsonb) TO supabase_auth_admin;
  END IF;
END;
$$;

-- 3. Views for Teacher join requests and Approved Student session status
CREATE OR REPLACE VIEW public.teacher_join_requests
WITH (security_invoker = true)
AS
SELECT
  sjr.id,
  sjr.session_id,
  sjr.session_student_id,
  ss.display_name,
  sjr.access_code_id,
  sjr.status,
  sjr.created_at,
  sjr.decided_at,
  sjr.expires_at,
  sjr.claimed_at,
  EXISTS (
    SELECT 1
    FROM public.student_sessions act
    WHERE act.session_student_id = sjr.session_student_id
      AND act.revoked_at IS NULL
      AND act.expires_at > now()
  ) AS has_active_session
FROM public.session_join_requests sjr
JOIN public.session_students ss ON ss.id = sjr.session_student_id;

CREATE OR REPLACE VIEW public.my_student_session
WITH (security_barrier = true)
AS
SELECT
  ss.id AS student_session_id,
  ss.session_id,
  ss.session_student_id,
  stu.display_name,
  gs.title AS session_title,
  gs.status AS session_status,
  ss.expires_at,
  ss.last_seen_at
FROM public.student_sessions ss
JOIN public.session_students stu ON stu.id = ss.session_student_id
JOIN public.game_sessions gs ON gs.id = ss.session_id
WHERE ss.id = app_private.current_active_student_session_id();

-- 4. RLS, Privileges, and Realtime Publication Updates
ALTER TABLE public.session_access_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_access_codes FORCE ROW LEVEL SECURITY;

ALTER TABLE public.session_join_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_join_requests FORCE ROW LEVEL SECURITY;

ALTER TABLE public.student_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_sessions FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  public.session_access_codes,
  public.session_join_requests,
  public.student_sessions
FROM PUBLIC, anon, authenticated;

-- Never grant SELECT on session_access_codes (code_hash stays invisible to clients)
-- Never grant SELECT on session_join_requests.claim_secret_hash
GRANT SELECT (
  id,
  session_id,
  session_student_id,
  access_code_id,
  status,
  created_at,
  decided_at,
  decided_by_teacher_id,
  expires_at,
  claimed_at
) ON public.session_join_requests TO authenticated;

GRANT SELECT ON public.student_sessions TO authenticated;
GRANT SELECT ON public.teacher_join_requests TO authenticated;
GRANT SELECT ON public.my_student_session TO authenticated;

CREATE POLICY session_access_codes_deny_all
  ON public.session_access_codes
  FOR SELECT
  TO authenticated
  USING (false);

CREATE POLICY session_join_requests_teacher_select
  ON public.session_join_requests
  FOR SELECT
  TO authenticated
  USING (app_private.is_session_teacher(session_id));

CREATE POLICY student_sessions_teacher_or_self_select
  ON public.student_sessions
  FOR SELECT
  TO authenticated
  USING (
    app_private.is_session_teacher(session_id)
    OR id = app_private.current_active_student_session_id()
  );

-- Publish student_sessions only (never publish session_access_codes or raw session_join_requests)
-- Teacher receives join_requested / join_approved / join_rejected / student_session_revoked via game_events.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'student_sessions'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.student_sessions;
    END IF;
  END IF;
END;
$$;

-- 5. Rate-limit and Edge Function Helper Functions inside app_private (service_role / internal only)

CREATE OR REPLACE FUNCTION app_private.check_and_increment_rate_limit(
  p_bucket_key text,
  p_max_attempts integer,
  p_window_seconds integer,
  p_block_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row app_private.join_rate_limits%ROWTYPE;
BEGIN
  IF p_bucket_key IS NULL OR btrim(p_bucket_key) = '' THEN
    RETURN false;
  END IF;

  INSERT INTO app_private.join_rate_limits (bucket_key, attempt_count, window_started_at, blocked_until, updated_at)
  VALUES (p_bucket_key, 0, now(), NULL, now())
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT *
  INTO v_row
  FROM app_private.join_rate_limits
  WHERE bucket_key = p_bucket_key
  FOR UPDATE;

  IF v_row.blocked_until IS NOT NULL AND v_row.blocked_until > now() THEN
    RETURN false;
  END IF;

  IF v_row.window_started_at + make_interval(secs => p_window_seconds) <= now() THEN
    UPDATE app_private.join_rate_limits
    SET attempt_count = 1,
        window_started_at = now(),
        blocked_until = NULL,
        updated_at = now()
    WHERE bucket_key = p_bucket_key;
    RETURN true;
  END IF;

  IF v_row.attempt_count + 1 > p_max_attempts THEN
    UPDATE app_private.join_rate_limits
    SET attempt_count = v_row.attempt_count + 1,
        blocked_until = now() + make_interval(secs => p_block_seconds),
        updated_at = now()
    WHERE bucket_key = p_bucket_key;
    RETURN false;
  END IF;

  UPDATE app_private.join_rate_limits
  SET attempt_count = v_row.attempt_count + 1,
      updated_at = now()
  WHERE bucket_key = p_bucket_key;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.store_session_access_code(
  p_session_id uuid,
  p_teacher_id uuid,
  p_code_hash text
)
RETURNS TABLE (
  access_code_id uuid,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_gs public.game_sessions%ROWTYPE;
  v_code_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF p_code_hash IS NULL OR length(btrim(p_code_hash)) < 32 THEN
    RAISE EXCEPTION 'Invalid code verifier';
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND OR v_gs.teacher_id <> p_teacher_id THEN
    RAISE EXCEPTION 'Only the owning teacher can issue an access code';
  END IF;

  IF v_gs.ended_at IS NOT NULL OR v_gs.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot issue access code for a closed session';
  END IF;

  -- Immediately revoke any prior active or expired-unrevoked code
  UPDATE public.session_access_codes
  SET revoked_at = now()
  WHERE session_id = p_session_id
    AND revoked_at IS NULL;

  v_expires_at := now() + interval '12 hours';

  INSERT INTO public.session_access_codes (
    session_id,
    code_hash,
    expires_at,
    created_by_teacher_id
  )
  VALUES (
    p_session_id,
    p_code_hash,
    v_expires_at,
    p_teacher_id
  )
  RETURNING id INTO v_code_id;

  INSERT INTO public.game_events (
    session_id,
    event_type,
    actor_teacher_id,
    visibility,
    payload
  )
  VALUES (
    p_session_id,
    'session_code_issued',
    p_teacher_id,
    'teacher',
    jsonb_build_object(
      'session_id', p_session_id,
      'access_code_id', v_code_id
    )
  );

  RETURN QUERY SELECT v_code_id, v_expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.verify_shared_access_code(
  p_code_hash text
)
RETURNS TABLE (
  session_id uuid,
  session_title text,
  access_code_id uuid,
  waiting_list jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sac public.session_access_codes%ROWTYPE;
  v_gs public.game_sessions%ROWTYPE;
  v_list jsonb;
BEGIN
  IF p_code_hash IS NULL OR btrim(p_code_hash) = '' THEN
    RETURN;
  END IF;

  SELECT *
  INTO v_sac
  FROM public.session_access_codes sac
  WHERE sac.code_hash = p_code_hash
    AND sac.revoked_at IS NULL
    AND sac.expires_at > now();

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions gs
  WHERE gs.id = v_sac.session_id
    AND gs.ended_at IS NULL
    AND gs.status NOT IN ('completed', 'cancelled');

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', ss.id,
        'display_name', ss.display_name,
        'has_active_session', EXISTS (
          SELECT 1
          FROM public.student_sessions act
          WHERE act.session_student_id = ss.id
            AND act.revoked_at IS NULL
            AND act.expires_at > now()
        )
      )
      ORDER BY ss.added_at ASC, ss.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_list
  FROM public.session_students ss
  WHERE ss.session_id = v_gs.id;

  RETURN QUERY SELECT v_gs.id, v_gs.title, v_sac.id, v_list;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.create_join_request(
  p_code_hash text,
  p_session_student_id uuid,
  p_claim_secret_hash text
)
RETURNS TABLE (
  request_id uuid,
  session_id uuid,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sac public.session_access_codes%ROWTYPE;
  v_gs public.game_sessions%ROWTYPE;
  v_stu public.session_students%ROWTYPE;
  v_req_id uuid;
  v_expires_at timestamptz;
BEGIN
  IF p_claim_secret_hash IS NULL OR length(btrim(p_claim_secret_hash)) < 32 THEN
    RAISE EXCEPTION 'Invalid join claim state';
  END IF;

  SELECT *
  INTO v_sac
  FROM public.session_access_codes sac
  WHERE sac.code_hash = p_code_hash
    AND sac.revoked_at IS NULL
    AND sac.expires_at > now();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unable to submit join request';
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions gs
  WHERE gs.id = v_sac.session_id
    AND gs.ended_at IS NULL
    AND gs.status NOT IN ('completed', 'cancelled');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unable to submit join request';
  END IF;

  SELECT *
  INTO v_stu
  FROM public.session_students ss
  WHERE ss.id = p_session_student_id
    AND ss.session_id = v_gs.id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unable to submit join request';
  END IF;

  v_expires_at := now() + interval '30 minutes';

  INSERT INTO public.session_join_requests (
    session_id,
    session_student_id,
    access_code_id,
    status,
    claim_secret_hash,
    expires_at
  )
  VALUES (
    v_gs.id,
    v_stu.id,
    v_sac.id,
    'pending',
    p_claim_secret_hash,
    v_expires_at
  )
  RETURNING id INTO v_req_id;

  INSERT INTO public.game_events (
    session_id,
    event_type,
    visibility,
    payload
  )
  VALUES (
    v_gs.id,
    'join_requested',
    'teacher',
    jsonb_build_object(
      'join_request_id', v_req_id,
      'session_student_id', v_stu.id,
      'display_name', v_stu.display_name
    )
  );

  RETURN QUERY SELECT v_req_id, v_gs.id, v_expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.poll_join_request_status(
  p_request_id uuid,
  p_claim_secret_hash text
)
RETURNS TABLE (
  status text,
  session_id uuid,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req public.session_join_requests%ROWTYPE;
  v_gs public.game_sessions%ROWTYPE;
  v_effective_status text;
BEGIN
  SELECT *
  INTO v_req
  FROM public.session_join_requests sjr
  WHERE sjr.id = p_request_id
    AND sjr.claim_secret_hash = p_claim_secret_hash;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions gs
  WHERE gs.id = v_req.session_id;

  IF v_gs.ended_at IS NOT NULL OR v_gs.status IN ('completed', 'cancelled') THEN
    v_effective_status := 'cancelled';
  ELSIF v_req.status = 'pending' AND v_req.expires_at <= now() THEN
    v_effective_status := 'expired';
  ELSE
    v_effective_status := v_req.status;
  END IF;

  RETURN QUERY SELECT v_effective_status, v_req.session_id, v_req.expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.prepare_approved_claim(
  p_request_id uuid,
  p_claim_secret_hash text
)
RETURNS TABLE (
  session_id uuid,
  session_student_id uuid,
  display_name text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req public.session_join_requests%ROWTYPE;
  v_gs public.game_sessions%ROWTYPE;
  v_stu public.session_students%ROWTYPE;
BEGIN
  SELECT *
  INTO v_req
  FROM public.session_join_requests sjr
  WHERE sjr.id = p_request_id
  FOR UPDATE;

  IF NOT FOUND OR v_req.claim_secret_hash <> p_claim_secret_hash THEN
    RAISE EXCEPTION 'Invalid join claim';
  END IF;

  IF v_req.status <> 'approved' THEN
    RAISE EXCEPTION 'Join request is not approved';
  END IF;

  IF v_req.claimed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Join request has already been claimed';
  END IF;

  IF v_req.expires_at <= now() THEN
    RAISE EXCEPTION 'Join request has expired';
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions gs
  WHERE gs.id = v_req.session_id;

  IF NOT FOUND OR v_gs.ended_at IS NOT NULL OR v_gs.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Classroom session is closed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.student_sessions act
    WHERE act.session_student_id = v_req.session_student_id
      AND act.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Student already holds an active connection';
  END IF;

  SELECT *
  INTO v_stu
  FROM public.session_students ss
  WHERE ss.id = v_req.session_student_id;

  RETURN QUERY SELECT v_req.session_id, v_req.session_student_id, v_stu.display_name;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.finalize_claimed_student_session(
  p_request_id uuid,
  p_claim_secret_hash text,
  p_auth_user_id uuid
)
RETURNS TABLE (
  student_session_id uuid,
  session_id uuid,
  session_student_id uuid,
  session_expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req public.session_join_requests%ROWTYPE;
  v_gs public.game_sessions%ROWTYPE;
  v_ss_id uuid;
  v_expires_at timestamptz;
BEGIN
  SELECT *
  INTO v_req
  FROM public.session_join_requests sjr
  WHERE sjr.id = p_request_id
  FOR UPDATE;

  IF NOT FOUND OR v_req.claim_secret_hash <> p_claim_secret_hash THEN
    RAISE EXCEPTION 'Invalid join claim';
  END IF;

  IF v_req.status <> 'approved' OR v_req.claimed_at IS NOT NULL OR v_req.expires_at <= now() THEN
    RAISE EXCEPTION 'Join request cannot be claimed';
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions gs
  WHERE gs.id = v_req.session_id;

  IF NOT FOUND OR v_gs.ended_at IS NOT NULL OR v_gs.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Classroom session is closed';
  END IF;

  v_expires_at := now() + interval '30 minutes';

  INSERT INTO public.student_sessions (
    session_id,
    session_student_id,
    join_request_id,
    auth_user_id,
    expires_at
  )
  VALUES (
    v_req.session_id,
    v_req.session_student_id,
    v_req.id,
    p_auth_user_id,
    v_expires_at
  )
  RETURNING id INTO v_ss_id;

  UPDATE public.session_join_requests
  SET claimed_at = now()
  WHERE id = v_req.id;

  RETURN QUERY SELECT v_ss_id, v_req.session_id, v_req.session_student_id, v_expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.renew_student_session_for_user(
  p_auth_user_id uuid
)
RETURNS TABLE (
  student_session_id uuid,
  session_id uuid,
  session_student_id uuid,
  session_expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ss public.student_sessions%ROWTYPE;
  v_gs public.game_sessions%ROWTYPE;
  v_new_expires_at timestamptz;
BEGIN
  SELECT *
  INTO v_ss
  FROM public.student_sessions ss
  WHERE ss.auth_user_id = p_auth_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_ss.revoked_at IS NOT NULL OR v_ss.expires_at <= now() THEN
    RETURN;
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions gs
  WHERE gs.id = v_ss.session_id;

  IF NOT FOUND OR v_gs.ended_at IS NOT NULL OR v_gs.status IN ('completed', 'cancelled') THEN
    RETURN;
  END IF;

  v_new_expires_at := now() + interval '30 minutes';

  UPDATE public.student_sessions
  SET expires_at = v_new_expires_at,
      last_seen_at = now()
  WHERE id = v_ss.id;

  RETURN QUERY SELECT v_ss.id, v_ss.session_id, v_ss.session_student_id, v_new_expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.list_revoked_ephemeral_auth_users(
  p_session_id uuid DEFAULT NULL
)
RETURNS TABLE (
  auth_user_id uuid
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ss.auth_user_id
  FROM public.student_sessions ss
  WHERE (p_session_id IS NULL OR ss.session_id = p_session_id)
    AND (ss.revoked_at IS NOT NULL OR ss.expires_at <= now());
$$;

-- Restrict app_private functions strictly from PUBLIC, anon, authenticated;
-- allow service_role when running on Supabase.
REVOKE ALL ON FUNCTION
  app_private.check_and_increment_rate_limit(text, integer, integer, integer),
  app_private.store_session_access_code(uuid, uuid, text),
  app_private.verify_shared_access_code(text),
  app_private.create_join_request(text, uuid, text),
  app_private.poll_join_request_status(uuid, text),
  app_private.prepare_approved_claim(uuid, text),
  app_private.finalize_claimed_student_session(uuid, text, uuid),
  app_private.renew_student_session_for_user(uuid),
  app_private.list_revoked_ephemeral_auth_users(uuid)
FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT USAGE ON SCHEMA app_private TO service_role;
    GRANT EXECUTE ON FUNCTION
      app_private.check_and_increment_rate_limit(text, integer, integer, integer),
      app_private.store_session_access_code(uuid, uuid, text),
      app_private.verify_shared_access_code(text),
      app_private.create_join_request(text, uuid, text),
      app_private.poll_join_request_status(uuid, text),
      app_private.prepare_approved_claim(uuid, text),
      app_private.finalize_claimed_student_session(uuid, text, uuid),
      app_private.renew_student_session_for_user(uuid),
      app_private.list_revoked_ephemeral_auth_users(uuid)
    TO service_role;
  END IF;
END;
$$;

-- 6. Public Teacher & Session RPCs for Phase 3

CREATE OR REPLACE FUNCTION public.ensure_teacher_profile(
  p_display_name text DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_profile public.profiles%ROWTYPE;
  v_email text;
  v_raw_username text;
  v_username text;
  v_display_name text;
BEGIN
  v_uid := app_private.current_teacher_id();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Teacher authentication required';
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid;

  IF FOUND THEN
    RETURN v_profile;
  END IF;

  SELECT u.email, u.raw_user_meta_data ->> 'username', u.raw_user_meta_data ->> 'display_name'
  INTO v_email, v_raw_username, v_display_name
  FROM auth.users u
  WHERE u.id = v_uid
    AND COALESCE(u.raw_app_meta_data ->> 'account_kind', '') <> 'ephemeral_student'
    AND COALESCE(u.is_anonymous, false) = false;

  IF v_email IS NULL THEN
    RAISE EXCEPTION 'Only teacher accounts may create a teacher profile';
  END IF;

  v_username := regexp_replace(
    lower(COALESCE(NULLIF(btrim(v_raw_username), ''), split_part(v_email, '@', 1))),
    '[^a-z0-9._-]',
    '',
    'g'
  );
  IF length(v_username) < 3 OR length(v_username) > 32 THEN
    v_username := 'teacher_' || left(replace(v_uid::text, '-', ''), 12);
  END IF;

  v_display_name := COALESCE(
    NULLIF(btrim(p_display_name), ''),
    NULLIF(btrim(v_display_name), ''),
    v_username
  );

  INSERT INTO public.profiles (id, username, display_name)
  VALUES (v_uid, v_username, v_display_name)
  ON CONFLICT (id) DO NOTHING
  RETURNING * INTO v_profile;

  IF v_profile.id IS NULL THEN
    SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  END IF;

  RETURN v_profile;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_session(p_title text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
  v_title text;
  v_session_id uuid;
BEGIN
  v_teacher_id := app_private.current_teacher_id();
  IF v_teacher_id IS NULL THEN
    RAISE EXCEPTION 'Teacher authentication required';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_teacher_id) THEN
    PERFORM public.ensure_teacher_profile(NULL);
  END IF;

  v_title := NULLIF(btrim(p_title), '');
  IF v_title IS NULL THEN
    RAISE EXCEPTION 'Session title is required';
  END IF;

  INSERT INTO public.game_sessions (teacher_id, title, status, rules_version)
  VALUES (v_teacher_id, v_title, 'roster', 2)
  RETURNING id INTO v_session_id;

  INSERT INTO public.rotation_cycles (session_id, cycle_number)
  VALUES (v_session_id, 1);

  INSERT INTO public.game_events (
    session_id,
    event_type,
    actor_teacher_id,
    visibility,
    payload
  )
  VALUES (
    v_session_id,
    'session_created',
    v_teacher_id,
    'teacher',
    jsonb_build_object('session_id', v_session_id)
  );

  RETURN v_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_session_student(p_session_id uuid, p_display_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text;
  v_student_id uuid;
  v_teacher_id uuid;
  v_status text;
BEGIN
  v_teacher_id := app_private.current_teacher_id();
  IF v_teacher_id IS NULL OR NOT app_private.is_session_teacher(p_session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can add students';
  END IF;

  SELECT status
  INTO v_status
  FROM public.game_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF v_status IS NULL OR v_status <> 'roster' THEN
    RAISE EXCEPTION 'Students can only be added while the session is in roster status';
  END IF;

  v_name := NULLIF(btrim(p_display_name), '');
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Student display name is required';
  END IF;

  INSERT INTO public.session_students (session_id, display_name)
  VALUES (p_session_id, v_name)
  RETURNING id INTO v_student_id;

  INSERT INTO public.game_events (
    session_id,
    event_type,
    actor_teacher_id,
    visibility,
    payload
  )
  VALUES (
    p_session_id,
    'student_added',
    v_teacher_id,
    'teacher',
    jsonb_build_object(
      'session_student_id', v_student_id,
      'display_name', v_name
    )
  );

  RETURN v_student_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_session_access_code(p_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
  v_code_id uuid;
BEGIN
  v_teacher_id := app_private.current_teacher_id();
  IF v_teacher_id IS NULL OR NOT app_private.is_session_teacher(p_session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can revoke the session access code';
  END IF;

  UPDATE public.session_access_codes
  SET revoked_at = now()
  WHERE session_id = p_session_id
    AND revoked_at IS NULL
  RETURNING id INTO v_code_id;

  IF v_code_id IS NOT NULL THEN
    INSERT INTO public.game_events (
      session_id,
      event_type,
      actor_teacher_id,
      visibility,
      payload
    )
    VALUES (
      p_session_id,
      'session_code_revoked',
      v_teacher_id,
      'teacher',
      jsonb_build_object(
        'session_id', p_session_id,
        'access_code_id', v_code_id
      )
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_join_request(p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
  v_req public.session_join_requests%ROWTYPE;
  v_gs public.game_sessions%ROWTYPE;
  v_revoked_session_id uuid;
BEGIN
  v_teacher_id := app_private.current_teacher_id();
  IF v_teacher_id IS NULL THEN
    RAISE EXCEPTION 'Teacher authentication required';
  END IF;

  SELECT *
  INTO v_req
  FROM public.session_join_requests sjr
  WHERE sjr.id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Join request not found';
  END IF;

  IF NOT app_private.is_session_teacher(v_req.session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can approve join requests';
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions gs
  WHERE gs.id = v_req.session_id
  FOR UPDATE;

  IF v_gs.ended_at IS NOT NULL OR v_gs.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot approve join requests for a closed session';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Join request is no longer pending';
  END IF;

  IF v_req.expires_at <= now() THEN
    UPDATE public.session_join_requests
    SET status = 'expired',
        decided_at = now()
    WHERE id = v_req.id;
    RAISE EXCEPTION 'Join request has expired';
  END IF;

  -- Lock target student row so concurrent approvals/claims cannot create duplicate active sessions
  PERFORM 1
  FROM public.session_students ss
  WHERE ss.id = v_req.session_student_id
  FOR UPDATE;

  -- Confirmed rejoin rule: approving a rejoin atomically revokes any prior active session
  UPDATE public.student_sessions
  SET revoked_at = now()
  WHERE session_student_id = v_req.session_student_id
    AND revoked_at IS NULL
  RETURNING id INTO v_revoked_session_id;

  IF v_revoked_session_id IS NOT NULL THEN
    INSERT INTO public.game_events (
      session_id,
      event_type,
      actor_teacher_id,
      visibility,
      payload
    )
    VALUES (
      v_req.session_id,
      'student_session_revoked',
      v_teacher_id,
      'teacher',
      jsonb_build_object(
        'student_session_id', v_revoked_session_id,
        'session_student_id', v_req.session_student_id
      )
    );
  END IF;

  UPDATE public.session_join_requests
  SET status = 'approved',
      decided_at = now(),
      decided_by_teacher_id = v_teacher_id
  WHERE id = v_req.id;

  INSERT INTO public.game_events (
    session_id,
    event_type,
    actor_teacher_id,
    visibility,
    payload
  )
  VALUES (
    v_req.session_id,
    'join_approved',
    v_teacher_id,
    'teacher',
    jsonb_build_object(
      'join_request_id', v_req.id,
      'session_student_id', v_req.session_student_id
    )
  );

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'session_id', v_req.session_id,
    'session_student_id', v_req.session_student_id,
    'replaced_prior_session', v_revoked_session_id IS NOT NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_join_request(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
  v_req public.session_join_requests%ROWTYPE;
BEGIN
  v_teacher_id := app_private.current_teacher_id();
  IF v_teacher_id IS NULL THEN
    RAISE EXCEPTION 'Teacher authentication required';
  END IF;

  SELECT *
  INTO v_req
  FROM public.session_join_requests sjr
  WHERE sjr.id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Join request not found';
  END IF;

  IF NOT app_private.is_session_teacher(v_req.session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can reject join requests';
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Join request is no longer pending';
  END IF;

  UPDATE public.session_join_requests
  SET status = 'rejected',
      decided_at = now(),
      decided_by_teacher_id = v_teacher_id
  WHERE id = v_req.id;

  INSERT INTO public.game_events (
    session_id,
    event_type,
    actor_teacher_id,
    visibility,
    payload
  )
  VALUES (
    v_req.session_id,
    'join_rejected',
    v_teacher_id,
    'teacher',
    jsonb_build_object(
      'join_request_id', v_req.id,
      'session_student_id', v_req.session_student_id
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_student_session(p_student_session_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
  v_ss public.student_sessions%ROWTYPE;
BEGIN
  v_teacher_id := app_private.current_teacher_id();
  IF v_teacher_id IS NULL THEN
    RAISE EXCEPTION 'Teacher authentication required';
  END IF;

  SELECT *
  INTO v_ss
  FROM public.student_sessions ss
  WHERE ss.id = p_student_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Student session not found';
  END IF;

  IF NOT app_private.is_session_teacher(v_ss.session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can revoke student sessions';
  END IF;

  IF v_ss.revoked_at IS NULL THEN
    UPDATE public.student_sessions
    SET revoked_at = now()
    WHERE id = v_ss.id;

    INSERT INTO public.game_events (
      session_id,
      event_type,
      actor_teacher_id,
      visibility,
      payload
    )
    VALUES (
      v_ss.session_id,
      'student_session_revoked',
      v_teacher_id,
      'teacher',
      jsonb_build_object(
        'student_session_id', v_ss.id,
        'session_student_id', v_ss.session_student_id
      )
    );
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.close_session(p_session_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
  v_gs public.game_sessions%ROWTYPE;
  v_active_round public.rounds%ROWTYPE;
  v_cycle_id uuid;
  v_all_satisfied boolean;
  v_final_status text;
  v_revoked_ss record;
BEGIN
  v_teacher_id := app_private.current_teacher_id();
  IF v_teacher_id IS NULL OR NOT app_private.is_session_teacher(p_session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can close the session';
  END IF;

  SELECT *
  INTO v_gs
  FROM public.game_sessions gs
  WHERE gs.id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Session not found';
  END IF;

  IF v_gs.status IN ('completed', 'cancelled') AND v_gs.ended_at IS NOT NULL THEN
    RETURN v_gs.status;
  END IF;

  -- Abandon any active or paused round first without writing participation or score
  SELECT *
  INTO v_active_round
  FROM public.rounds r
  WHERE r.session_id = p_session_id
    AND r.status IN ('active', 'paused')
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.rounds
    SET status = 'abandoned',
        final_question_count = NULL,
        outcome = NULL,
        ended_at = now()
    WHERE id = v_active_round.id;

    UPDATE public.round_assignments
    SET assignment_status = 'released',
        released_at = now()
    WHERE round_id = v_active_round.id
      AND assignment_status = 'active';

    UPDATE public.cycle_pairings
    SET status = 'pending'
    WHERE id = v_active_round.pairing_id;

    INSERT INTO public.game_events (
      session_id,
      round_id,
      event_type,
      actor_teacher_id,
      visibility,
      payload
    )
    VALUES
      (
        p_session_id,
        v_active_round.id,
        'round_abandoned',
        v_teacher_id,
        'teacher',
        jsonb_build_object('round_id', v_active_round.id, 'pairing_id', v_active_round.pairing_id)
      ),
      (
        p_session_id,
        v_active_round.id,
        'secret_keeper_round_ended',
        v_teacher_id,
        'secret_keeper',
        jsonb_build_object('round_id', v_active_round.id, 'round_status', 'abandoned')
      );
  END IF;

  SELECT rc.id
  INTO v_cycle_id
  FROM public.rotation_cycles rc
  WHERE rc.session_id = p_session_id;

  SELECT (
    v_cycle_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.cycle_pairings cp WHERE cp.cycle_id = v_cycle_id)
    AND NOT EXISTS (
      SELECT 1
      FROM public.cycle_pairings cp
      WHERE cp.cycle_id = v_cycle_id
        AND cp.status <> 'satisfied'
    )
  )
  INTO v_all_satisfied;

  v_final_status := CASE WHEN v_all_satisfied THEN 'completed' ELSE 'cancelled' END;

  UPDATE public.game_sessions
  SET status = v_final_status,
      ended_at = now()
  WHERE id = p_session_id;

  UPDATE public.session_access_codes
  SET revoked_at = now()
  WHERE session_id = p_session_id
    AND revoked_at IS NULL;

  UPDATE public.session_join_requests
  SET status = 'expired',
      decided_at = COALESCE(decided_at, now())
  WHERE session_id = p_session_id
    AND status = 'pending';

  FOR v_revoked_ss IN
    UPDATE public.student_sessions
    SET revoked_at = now()
    WHERE session_id = p_session_id
      AND revoked_at IS NULL
    RETURNING id, session_student_id
  LOOP
    INSERT INTO public.game_events (
      session_id,
      event_type,
      actor_teacher_id,
      visibility,
      payload
    )
    VALUES (
      p_session_id,
      'student_session_revoked',
      v_teacher_id,
      'teacher',
      jsonb_build_object(
        'student_session_id', v_revoked_ss.id,
        'session_student_id', v_revoked_ss.session_student_id
      )
    );
  END LOOP;

  INSERT INTO public.game_events (
    session_id,
    event_type,
    actor_teacher_id,
    visibility,
    payload
  )
  VALUES (
    p_session_id,
    'session_closed',
    v_teacher_id,
    'teacher',
    jsonb_build_object('session_id', p_session_id, 'status', v_final_status)
  );

  RETURN v_final_status;
END;
$$;

REVOKE ALL ON FUNCTION
  public.ensure_teacher_profile(text),
  public.create_session(text),
  public.add_session_student(uuid, text),
  public.revoke_session_access_code(uuid),
  public.approve_join_request(uuid),
  public.reject_join_request(uuid),
  public.revoke_student_session(uuid),
  public.close_session(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.ensure_teacher_profile(text),
  public.create_session(text),
  public.add_session_student(uuid, text),
  public.revoke_session_access_code(uuid),
  public.approve_join_request(uuid),
  public.reject_join_request(uuid),
  public.revoke_student_session(uuid),
  public.close_session(uuid)
TO authenticated;
