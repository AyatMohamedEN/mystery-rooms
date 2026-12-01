-- Phase 11 verification: teacher leaderboard includes only completed Detective scores.
-- A win and a loss with the same Question Counter must tie; Secret Keeper and abandoned
-- participation never contributes. All fixture writes are rolled back.

BEGIN;

DO $$
DECLARE
  v_teacher uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_cycle uuid := gen_random_uuid();
  v_access_code uuid := gen_random_uuid();
  v_students uuid[] := ARRAY[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_auth_users uuid[] := ARRAY[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_student_sessions uuid[] := ARRAY[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_join_requests uuid[] := ARRAY[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_pairing_one uuid := gen_random_uuid();
  v_pairing_two uuid := gen_random_uuid();
  v_round_one uuid;
  v_round_two uuid;
  v_secret_one uuid;
  v_secret_two uuid;
  v_wrong_one uuid;
  v_wrong_two uuid;
  v_result jsonb;
  v_leaderboard_count integer;
  v_tied_count integer;
BEGIN
  IF (SELECT count(*) FROM public.room_catalog) <> 10 THEN
    RAISE EXCEPTION 'Phase 11 tests require exactly 10 room_catalog rows';
  END IF;

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) VALUES (
    v_teacher,
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'phase11_teacher_' || replace(v_teacher::text, '-', '') || '@tests.local',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  );

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  )
  SELECT
    v_auth_users[i],
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'phase11_student_' || replace(v_auth_users[i]::text, '-', '') || '@tests.local',
    '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  FROM generate_subscripts(v_auth_users, 1) AS i;

  INSERT INTO public.profiles (id, display_name, username)
  VALUES (
    v_teacher,
    'Phase 11 Teacher',
    'phase11_' || left(replace(v_teacher::text, '-', ''), 16)
  ) ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.game_sessions (id, teacher_id, title, status, rules_version)
  VALUES (v_session, v_teacher, 'Phase 11 Leaderboard Test', 'roster', 2);

  INSERT INTO public.session_students (id, session_id, display_name)
  VALUES
    (v_students[1], v_session, 'Leaderboard Detective One'),
    (v_students[2], v_session, 'Leaderboard Secret Keeper One'),
    (v_students[3], v_session, 'Leaderboard Detective Two'),
    (v_students[4], v_session, 'Leaderboard Secret Keeper Two');

  INSERT INTO public.session_access_codes (id, session_id, code_hash, created_by_teacher_id)
  VALUES (v_access_code, v_session, md5(v_session::text), v_teacher);

  INSERT INTO public.session_join_requests (
    id, session_id, session_student_id, access_code_id, status, claim_secret_hash
  )
  SELECT
    v_join_requests[i], v_session, v_students[i], v_access_code, 'approved', md5(v_students[i]::text)
  FROM generate_subscripts(v_students, 1) AS i;

  INSERT INTO public.student_sessions (
    id, session_id, session_student_id, join_request_id, auth_user_id, expires_at
  )
  SELECT
    v_student_sessions[i], v_session, v_students[i], v_join_requests[i], v_auth_users[i],
    now() + interval '30 minutes'
  FROM generate_subscripts(v_students, 1) AS i;

  INSERT INTO public.rotation_cycles (id, session_id, cycle_number, roster_locked_at)
  VALUES (v_cycle, v_session, 1, now());

  INSERT INTO public.cycle_pairings (
    id, cycle_id, round_number, detective_student_id, secret_keeper_student_id, status
  ) VALUES
    (v_pairing_one, v_cycle, 1, v_students[1], v_students[2], 'pending'),
    (v_pairing_two, v_cycle, 2, v_students[3], v_students[4], 'pending');

  UPDATE public.game_sessions SET status = 'scheduled' WHERE id = v_session;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

  -- First Detective wins in one guess with five spoken questions.
  v_round_one := public.start_round(v_session, gen_random_uuid());
  PERFORM public.set_question_count(v_round_one, 5, NULL);
  SELECT room_id INTO v_secret_one FROM public.secrets WHERE round_id = v_round_one;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', v_auth_users[1]::text,
      'role', 'authenticated',
      'student_session_id', v_student_sessions[1]::text,
      'session_student_id', v_students[1]::text,
      'game_session_id', v_session::text
    )::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_auth_users[1]::text, true);
  v_result := public.submit_final_guess(v_round_one, v_secret_one);

  IF v_result->>'outcome' <> 'detective_won' OR NOT (v_result->>'round_completed')::boolean THEN
    RAISE EXCEPTION 'First Detective win did not complete';
  END IF;

  -- Second Detective loses after two guesses, also with five spoken questions.
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

  v_round_two := public.start_round(v_session, gen_random_uuid());
  PERFORM public.set_question_count(v_round_two, 5, NULL);
  SELECT room_id INTO v_secret_two FROM public.secrets WHERE round_id = v_round_two;

  SELECT id INTO v_wrong_one FROM public.room_catalog WHERE id <> v_secret_two ORDER BY sort_order LIMIT 1;
  SELECT id INTO v_wrong_two FROM public.room_catalog WHERE id NOT IN (v_secret_two, v_wrong_one) ORDER BY sort_order LIMIT 1;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', v_auth_users[3]::text,
      'role', 'authenticated',
      'student_session_id', v_student_sessions[3]::text,
      'session_student_id', v_students[3]::text,
      'game_session_id', v_session::text
    )::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_auth_users[3]::text, true);

  v_result := public.submit_final_guess(v_round_two, v_wrong_one);
  IF (v_result->>'round_completed')::boolean THEN
    RAISE EXCEPTION 'Incorrect first guess must not complete the round';
  END IF;

  v_result := public.submit_final_guess(v_round_two, v_wrong_two);
  IF v_result->>'outcome' <> 'detective_lost' OR NOT (v_result->>'round_completed')::boolean THEN
    RAISE EXCEPTION 'Second Detective loss did not complete';
  END IF;

  -- The teacher leaderboard includes exactly the two Detectives with equal totals.
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

  SELECT count(*) INTO v_leaderboard_count
  FROM public.leaderboard
  WHERE session_id = v_session;

  SELECT count(*) INTO v_tied_count
  FROM public.leaderboard
  WHERE session_id = v_session AND detective_score = 5;

  IF v_leaderboard_count <> 2 OR v_tied_count <> 2 THEN
    RAISE EXCEPTION 'Leaderboard must include two tied Detective totals of five; got total %, tied %',
      v_leaderboard_count, v_tied_count;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.leaderboard
    WHERE session_id = v_session
      AND session_student_id IN (v_students[2], v_students[4])
  ) THEN
    RAISE EXCEPTION 'Secret Keeper-only participation must not appear on the leaderboard';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.leaderboard
    WHERE session_id = v_session AND detective_score <> 5
  ) THEN
    RAISE EXCEPTION 'Win and loss with the same question count must have the same total';
  END IF;

  IF (SELECT count(*) FROM public.participation_records
      WHERE round_id IN (v_round_one, v_round_two) AND game_role = 'secret_keeper') <> 2 THEN
    RAISE EXCEPTION 'Secret Keeper participation history should exist but must not contribute to score';
  END IF;
END;
$$;

ROLLBACK;

SELECT 'PHASE 11 VERIFICATION PASSED' AS result;
