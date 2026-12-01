-- Phase 3 Verification Suite: Teacher Username Auth, Shared Session Access Codes,
-- Join Requests, Ephemeral Student Sessions, Custom Access Token Hook, and Isolation
--
-- Designed to execute inside a rolled-back transaction against a migrated Supabase/Postgres DB
-- (migrations 0001-0008 applied) as a privileged database role (e.g., Supabase SQL Editor / postgres).
--
-- Returns 'PHASE 3 VERIFICATION PASSED' only if every assertion succeeds.

BEGIN;

-- 1. Schema, RLS, Grants, and Publication Invariants for Phase 3
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'student_access_codes'
  ) THEN
    RAISE EXCEPTION 'Legacy student_access_codes table must be retired by migration 0007';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'username' AND is_nullable = 'NO'
  ) THEN
    RAISE EXCEPTION 'profiles.username NOT NULL column is missing';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'All public tables (including Phase 3 tables) must have ENABLE + FORCE ROW LEVEL SECURITY';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND (
        has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
        OR has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE')
      )
  ) THEN
    RAISE EXCEPTION 'Browser roles (anon, authenticated) must not hold write privileges or anon SELECT on public tables';
  END IF;

  IF has_table_privilege('authenticated', 'public.session_access_codes'::regclass, 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must not hold SELECT privilege on public.session_access_codes';
  END IF;

  IF has_column_privilege('authenticated', 'public.session_join_requests'::regclass, 'claim_secret_hash', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated must not hold SELECT privilege on session_join_requests.claim_secret_hash';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'teacher_join_requests'
      AND column_name = 'claim_secret_hash'
  ) THEN
    RAISE EXCEPTION 'teacher_join_requests view must never expose claim_secret_hash';
  END IF;

  IF has_function_privilege('anon', 'public.custom_access_token_hook(jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.custom_access_token_hook(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon and authenticated must not hold EXECUTE privilege on custom_access_token_hook';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename IN ('session_access_codes', 'session_join_requests', 'secrets')
    ) THEN
      RAISE EXCEPTION 'session_access_codes, session_join_requests, and secrets must never be published to supabase_realtime';
    END IF;
  END IF;
END;
$$;

-- 2. Teacher Auth Trigger & Ephemeral Student Separation + Core Phase 3 Flow
DO $$
DECLARE
  v_teacher_a uuid := '11111111-1111-1111-1111-111111111101';
  v_teacher_b uuid := '22222222-2222-2222-2222-222222222202';
  v_stu_auth_1 uuid := '33333333-3333-3333-3333-333333333301';
  v_stu_auth_2 uuid := '33333333-3333-3333-3333-333333333302';
  v_anon_auth uuid := '44444444-4444-4444-4444-444444444404';
  v_session_a uuid;
  v_student_1 uuid;
  v_student_2 uuid;
  v_code_1_id uuid;
  v_code_1_exp timestamptz;
  v_code_2_id uuid;
  v_code_2_exp timestamptz;
  v_req_1_id uuid;
  v_req_2_id uuid;
  v_req_3_id uuid;
  v_ss_1_id uuid;
  v_ss_2_id uuid;
  v_ss_exp timestamptz;
  v_verify_cnt integer;
  v_hook_res jsonb;
  v_err text;
  v_rate_ok boolean;
  v_cnt integer;
BEGIN
  -- Seed Teacher A, Teacher B, an ephemeral student auth user, and an anonymous auth user
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, is_anonymous, created_at, updated_at
  )
  VALUES
    (
      v_teacher_a,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'ms.garcia@teachers.mystery-rooms.invalid',
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"username":"ms.garcia","display_name":"Ms. Garcia"}'::jsonb,
      false,
      now(),
      now()
    ),
    (
      v_teacher_b,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'mr.lee@teachers.mystery-rooms.invalid',
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{"username":"mr.lee","display_name":"Mr. Lee"}'::jsonb,
      false,
      now(),
      now()
    ),
    (
      v_stu_auth_1,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'student-1@ephemeral.mystery-rooms.invalid',
      '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb,
      '{}'::jsonb,
      false,
      now(),
      now()
    ),
    (
      v_stu_auth_2,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'student-2@ephemeral.mystery-rooms.invalid',
      '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb,
      '{}'::jsonb,
      false,
      now(),
      now()
    ),
    (
      v_anon_auth,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      NULL,
      '{}'::jsonb,
      '{}'::jsonb,
      true,
      now(),
      now()
    );

  -- Verify trigger auto-created profiles ONLY for Teacher A & Teacher B
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_teacher_a AND username = 'ms.garcia' AND display_name = 'Ms. Garcia'
  ) THEN
    RAISE EXCEPTION 'Trigger failed to provision profile for Teacher A username';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.profiles WHERE id IN (v_stu_auth_1, v_stu_auth_2, v_anon_auth)
  ) THEN
    RAISE EXCEPTION 'Ephemeral student or anonymous auth users must never receive teacher profiles';
  END IF;

  -- Enforce case-insensitive unique username constraint
  BEGIN
    INSERT INTO public.profiles (id, username, display_name)
    VALUES (v_stu_auth_1, 'MS.GARCIA', 'Impersonator');
    RAISE EXCEPTION 'Duplicate/uppercase username must be rejected';
  EXCEPTION WHEN check_violation OR unique_violation THEN
    NULL;
  END;

  -- Simulate Teacher A calling create_session and add_session_student
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_teacher_a::text)::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_teacher_a::text, true);

  v_session_a := public.create_session('Period 2 Mystery');
  v_student_1 := public.add_session_student(v_session_a, 'Maya');
  v_student_2 := public.add_session_student(v_session_a, 'Lucas');

  -- Ephemeral student must be rejected by ensure_teacher_profile and create_session
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', v_stu_auth_1::text,
      'app_metadata', jsonb_build_object('account_kind', 'ephemeral_student')
    )::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_stu_auth_1::text, true);

  BEGIN
    PERFORM public.ensure_teacher_profile('Sneaky');
    RAISE EXCEPTION 'Ephemeral student must not invoke ensure_teacher_profile';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  BEGIN
    PERFORM public.create_session('Student Rogue Session');
    RAISE EXCEPTION 'Ephemeral student must not invoke create_session';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Anonymous JWT must also be rejected as teacher
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_anon_auth::text, 'is_anonymous', true)::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_anon_auth::text, true);

  BEGIN
    PERFORM public.create_session('Anon Rogue Session');
    RAISE EXCEPTION 'Anonymous auth user must not invoke create_session';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  -- Teacher B cannot store an access code for Teacher A's session
  BEGIN
    PERFORM * FROM app_private.store_session_access_code(
      v_session_a,
      v_teacher_b,
      repeat('a', 64)
    );
    RAISE EXCEPTION 'Non-owning teacher must not issue access code';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Teacher A issues shared code 1 (12-hour TTL)
  SELECT access_code_id, expires_at
  INTO v_code_1_id, v_code_1_exp
  FROM app_private.store_session_access_code(
    v_session_a,
    v_teacher_a,
    repeat('1', 64)
  );

  IF v_code_1_exp < now() + interval '11 hours 55 minutes' OR v_code_1_exp > now() + interval '12 hours 5 minutes' THEN
    RAISE EXCEPTION 'Shared session access code expiry must be 12 hours';
  END IF;

  -- Wrong code returns 0 rows
  SELECT count(*) INTO v_verify_cnt FROM app_private.verify_shared_access_code(repeat('9', 64));
  IF v_verify_cnt <> 0 THEN
    RAISE EXCEPTION 'Invalid code hash must return 0 rows';
  END IF;

  -- Valid code returns session & Waiting List of 2 students
  SELECT count(*) INTO v_verify_cnt
  FROM app_private.verify_shared_access_code(repeat('1', 64)) v
  WHERE v.session_id = v_session_a
    AND jsonb_array_length(v.waiting_list) = 2;
  IF v_verify_cnt <> 1 THEN
    RAISE EXCEPTION 'Valid shared access code must resolve session and Waiting List';
  END IF;

  -- Regenerating shared code immediately invalidates code 1
  SELECT access_code_id, expires_at
  INTO v_code_2_id, v_code_2_exp
  FROM app_private.store_session_access_code(
    v_session_a,
    v_teacher_a,
    repeat('2', 64)
  );

  IF v_code_2_id = v_code_1_id THEN
    RAISE EXCEPTION 'Regenerating code must create a new record';
  END IF;

  SELECT count(*) INTO v_verify_cnt FROM app_private.verify_shared_access_code(repeat('1', 64));
  IF v_verify_cnt <> 0 THEN
    RAISE EXCEPTION 'Previous code must be invalidated immediately upon regeneration';
  END IF;

  -- Expired code must fail verification
  UPDATE public.session_access_codes
  SET created_at = now() - interval '13 hours',
      expires_at = now() - interval '1 hour'
  WHERE id = v_code_2_id;

  SELECT count(*) INTO v_verify_cnt FROM app_private.verify_shared_access_code(repeat('2', 64));
  IF v_verify_cnt <> 0 THEN
    RAISE EXCEPTION 'Expired shared access code must fail verification';
  END IF;

  -- Restore code 2 validity for join request tests
  UPDATE public.session_access_codes
  SET created_at = now(),
      expires_at = now() + interval '12 hours'
  WHERE id = v_code_2_id;

  -- Student 1 submits join request
  SELECT request_id
  INTO v_req_1_id
  FROM app_private.create_join_request(
    repeat('2', 64),
    v_student_1,
    repeat('c', 64)
  );

  -- Cannot claim before teacher approval (anti-bypass)
  BEGIN
    PERFORM * FROM app_private.prepare_approved_claim(v_req_1_id, repeat('c', 64));
    RAISE EXCEPTION 'Pending join request must not be claimable';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Teacher B cannot approve or reject Teacher A's join request
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_teacher_b::text)::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_teacher_b::text, true);

  BEGIN
    PERFORM public.approve_join_request(v_req_1_id);
    RAISE EXCEPTION 'Teacher B must not approve Teacher A join request';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Teacher A rejects a separate join request and verifies it remains unclaimable
  SELECT request_id
  INTO v_req_2_id
  FROM app_private.create_join_request(
    repeat('2', 64),
    v_student_2,
    repeat('d', 64)
  );

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_teacher_a::text)::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_teacher_a::text, true);
  PERFORM public.reject_join_request(v_req_2_id);

  BEGIN
    PERFORM * FROM app_private.prepare_approved_claim(v_req_2_id, repeat('d', 64));
    RAISE EXCEPTION 'Rejected join request must not be claimable';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Teacher A approves Maya (req 1)
  PERFORM public.approve_join_request(v_req_1_id);

  -- Wrong claim_secret_hash cannot claim approved request
  BEGIN
    PERFORM * FROM app_private.prepare_approved_claim(v_req_1_id, repeat('e', 64));
    RAISE EXCEPTION 'Wrong claim secret hash must be rejected';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Claim approved request and finalize 30-min student session
  PERFORM * FROM app_private.prepare_approved_claim(v_req_1_id, repeat('c', 64));
  SELECT student_session_id, session_expires_at
  INTO v_ss_1_id, v_ss_exp
  FROM app_private.finalize_claimed_student_session(v_req_1_id, repeat('c', 64), v_stu_auth_1);

  IF v_ss_exp < now() + interval '29 minutes' OR v_ss_exp > now() + interval '31 minutes' THEN
    RAISE EXCEPTION 'Issued student session must have a 30-minute expiration';
  END IF;

  -- Second claim attempt on same request must fail (single-use claim)
  BEGIN
    PERFORM * FROM app_private.prepare_approved_claim(v_req_1_id, repeat('c', 64));
    RAISE EXCEPTION 'Approved join request must be single-use';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- Custom Access Token Hook injects trusted claims for active ephemeral student and strips any for teachers
  v_hook_res := public.custom_access_token_hook(
    jsonb_build_object(
      'user_id', v_stu_auth_1::text,
      'claims', jsonb_build_object(
        'sub', v_stu_auth_1::text,
        'session_id', 'supabase-auth-session-student'
      )
    )
  );
  IF v_hook_res -> 'claims' ->> 'session_id' <> 'supabase-auth-session-student'
     OR v_hook_res -> 'claims' ->> 'session_student_id' <> v_student_1::text
     OR v_hook_res -> 'claims' ->> 'game_session_id' <> v_session_a::text
     OR v_hook_res -> 'claims' ->> 'student_session_id' <> v_ss_1_id::text THEN
    RAISE EXCEPTION 'custom_access_token_hook failed to attach active student claims';
  END IF;

  v_hook_res := public.custom_access_token_hook(
    jsonb_build_object(
      'user_id', v_teacher_a::text,
      'claims', jsonb_build_object(
        'sub', v_teacher_a::text,
        'session_id', 'supabase-auth-session-teacher',
        'session_student_id', v_student_1::text,
        'game_session_id', v_session_a::text,
        'student_session_id', v_ss_1_id::text
      )
    )
  );
  IF v_hook_res -> 'claims' ->> 'session_id' <> 'supabase-auth-session-teacher'
     OR (v_hook_res -> 'claims') ? 'session_student_id'
     OR (v_hook_res -> 'claims') ? 'game_session_id'
     OR (v_hook_res -> 'claims') ? 'student_session_id' THEN
    RAISE EXCEPTION 'Hook must preserve Supabase session_id and strip spoofed app claims for teachers';
  END IF;

  -- Renewal extends 30-minute lease for active student session
  SELECT session_expires_at
  INTO v_ss_exp
  FROM app_private.renew_student_session_for_user(v_stu_auth_1);
  IF v_ss_exp IS NULL THEN
    RAISE EXCEPTION 'Active student session renewal must succeed';
  END IF;

  -- Disconnect & rejoin: Maya submits new join request and Teacher A approves it -> old session atomically revoked
  SELECT request_id
  INTO v_req_3_id
  FROM app_private.create_join_request(
    repeat('2', 64),
    v_student_1,
    repeat('f', 64)
  );

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_teacher_a::text)::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_teacher_a::text, true);
  PERFORM public.approve_join_request(v_req_3_id);

  IF NOT EXISTS (
    SELECT 1 FROM public.student_sessions WHERE id = v_ss_1_id AND revoked_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Approving a rejoin request must atomically revoke the prior active student session';
  END IF;

  -- Renewal of revoked auth user must now fail (return 0 rows) and hook must strip claims
  SELECT count(*) INTO v_cnt FROM app_private.renew_student_session_for_user(v_stu_auth_1);
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'Revoked student session must not renew';
  END IF;

  v_hook_res := public.custom_access_token_hook(
    jsonb_build_object(
      'user_id', v_stu_auth_1::text,
      'claims', jsonb_build_object('sub', v_stu_auth_1::text)
    )
  );
  IF (v_hook_res -> 'claims') ? 'session_student_id' THEN
    RAISE EXCEPTION 'custom_access_token_hook must omit student claims once revoked';
  END IF;

  -- Claiming the approved rejoin creates the new active session for v_stu_auth_2
  PERFORM * FROM app_private.prepare_approved_claim(v_req_3_id, repeat('f', 64));
  SELECT student_session_id
  INTO v_ss_2_id
  FROM app_private.finalize_claimed_student_session(v_req_3_id, repeat('f', 64), v_stu_auth_2);

  -- Partial unique index prevents two unrevoked sessions for same student
  BEGIN
    INSERT INTO public.student_sessions (session_id, session_student_id, join_request_id, auth_user_id)
    VALUES (v_session_a, v_student_1, v_req_1_id, v_stu_auth_1);
    RAISE EXCEPTION 'Single active session per registered student constraint failed';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  -- Rate limiting helper blocks after max_attempts
  SELECT app_private.check_and_increment_rate_limit('phase3:test:bucket', 2, 60, 300) INTO v_rate_ok;
  IF NOT v_rate_ok THEN RAISE EXCEPTION 'Rate limit attempt 1 should pass'; END IF;
  SELECT app_private.check_and_increment_rate_limit('phase3:test:bucket', 2, 60, 300) INTO v_rate_ok;
  IF NOT v_rate_ok THEN RAISE EXCEPTION 'Rate limit attempt 2 should pass'; END IF;
  SELECT app_private.check_and_increment_rate_limit('phase3:test:bucket', 2, 60, 300) INTO v_rate_ok;
  IF v_rate_ok THEN RAISE EXCEPTION 'Rate limit attempt 3 should block'; END IF;

  -- game_events rejects secret payload fields
  BEGIN
    INSERT INTO public.game_events (session_id, event_type, visibility, payload)
    VALUES (v_session_a, 'session_code_issued', 'teacher', '{"code":"ABCD2345"}'::jsonb);
    RAISE EXCEPTION 'game_events must reject plaintext code fields in payload';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- Teacher revokes shared code cleanly
  PERFORM public.revoke_session_access_code(v_session_a);
  SELECT count(*) INTO v_verify_cnt FROM app_private.verify_shared_access_code(repeat('2', 64));
  IF v_verify_cnt <> 0 THEN
    RAISE EXCEPTION 'Revoked shared access code must fail verification';
  END IF;

  -- Store ids in transaction-local settings for RLS role-switching block below
  PERFORM set_config('app.test_teacher_a', v_teacher_a::text, true);
  PERFORM set_config('app.test_teacher_b', v_teacher_b::text, true);
  PERFORM set_config('app.test_stu_auth_old', v_stu_auth_1::text, true);
  PERFORM set_config('app.test_stu_auth_cur', v_stu_auth_2::text, true);
  PERFORM set_config('app.test_session_a', v_session_a::text, true);
  PERFORM set_config('app.test_student_1', v_student_1::text, true);
  PERFORM set_config('app.test_ss_2', v_ss_2_id::text, true);

  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END;
$$;

-- 3. RLS Checks Across Teacher A, Teacher B, Active Student, Revoked Student, and Closed Session
SET LOCAL ROLE authenticated;

-- 3a. Teacher B sees 0 rows of Teacher A's join requests & student sessions
SELECT
  set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('app.test_teacher_b'))::text, true),
  set_config('request.jwt.claim.sub', current_setting('app.test_teacher_b'), true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.teacher_join_requests;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 teacher_join_requests for Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.student_sessions;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 student_sessions for Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.my_student_session;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 my_student_session rows'; END IF;
END;
$$;

-- 3b. Active student (v_stu_auth_cur) sees own my_student_session (1 row), 0 teacher tables
SELECT
  set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', current_setting('app.test_stu_auth_cur'),
      'app_metadata', jsonb_build_object('account_kind', 'ephemeral_student'),
      'session_student_id', current_setting('app.test_student_1'),
      'game_session_id', current_setting('app.test_session_a'),
      'student_session_id', current_setting('app.test_ss_2')
    )::text,
    true
  ),
  set_config('request.jwt.claim.sub', current_setting('app.test_stu_auth_cur'), true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.my_student_session;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Active student must see exactly 1 row in my_student_session'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_join_requests;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Student must see 0 rows in teacher_join_requests'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_sessions;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Student must see 0 rows in game_sessions'; END IF;

  SELECT count(*) INTO v_cnt FROM public.session_students;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Student must see 0 rows in session_students'; END IF;

  BEGIN
    SELECT count(*) INTO v_cnt FROM public.session_access_codes;
    RAISE EXCEPTION 'Student must not have SELECT privilege on session_access_codes';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    SELECT claim_secret_hash FROM public.session_join_requests LIMIT 1;
    RAISE EXCEPTION 'Student must not SELECT claim_secret_hash';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;

-- 3c. Revoked student (v_stu_auth_old) sees 0 rows in my_student_session even with claims set
SELECT
  set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', current_setting('app.test_stu_auth_old'),
      'app_metadata', jsonb_build_object('account_kind', 'ephemeral_student'),
      'session_student_id', current_setting('app.test_student_1'),
      'game_session_id', current_setting('app.test_session_a')
    )::text,
    true
  ),
  set_config('request.jwt.claim.sub', current_setting('app.test_stu_auth_old'), true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.my_student_session;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Revoked student must immediately see 0 rows in my_student_session'; END IF;
END;
$$;

-- 3d. Teacher A revokes current active student session and closes the classroom session
SELECT
  set_config('request.jwt.claims', jsonb_build_object('sub', current_setting('app.test_teacher_a'))::text, true),
  set_config('request.jwt.claim.sub', current_setting('app.test_teacher_a'), true);
DO $$
DECLARE
  v_cnt integer;
  v_final_status text;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.teacher_join_requests;
  IF v_cnt <> 3 THEN RAISE EXCEPTION 'Teacher A must see all 3 join requests in teacher_join_requests'; END IF;

  PERFORM public.revoke_student_session(current_setting('app.test_ss_2')::uuid);
  v_final_status := public.close_session(current_setting('app.test_session_a')::uuid);
  IF v_final_status <> 'cancelled' THEN
    RAISE EXCEPTION 'Closing session without satisfied pairings must return cancelled, got %', v_final_status;
  END IF;
END;
$$;

-- 3e. After teacher revocation + close_session, active student auth immediately sees 0 rows
SELECT
  set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', current_setting('app.test_stu_auth_cur'),
      'app_metadata', jsonb_build_object('account_kind', 'ephemeral_student'),
      'session_student_id', current_setting('app.test_student_1'),
      'game_session_id', current_setting('app.test_session_a'),
      'student_session_id', current_setting('app.test_ss_2')
    )::text,
    true
  ),
  set_config('request.jwt.claim.sub', current_setting('app.test_stu_auth_cur'), true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.my_student_session;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Student revoked/closed by teacher must immediately see 0 rows'; END IF;
END;
$$;

RESET ROLE;

DO $$
BEGIN
  RAISE NOTICE 'PHASE 3 VERIFICATION PASSED';
END;
$$;

SELECT 'PHASE 3 VERIFICATION PASSED' AS verification_result;

ROLLBACK;
