-- Phase 7 verification: teacher-only round controls and atomic Question Counter.
-- Run as postgres in Supabase SQL Editor. All fixture writes are rolled back.

BEGIN;

DO $phase7$
DECLARE
  v_teacher uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_detective uuid := gen_random_uuid();
  v_secret_keeper uuid := gen_random_uuid();
  v_detective_auth uuid := gen_random_uuid();
  v_secret_keeper_auth uuid := gen_random_uuid();
  v_detective_session uuid := gen_random_uuid();
  v_secret_keeper_session uuid := gen_random_uuid();
  v_access_code uuid := gen_random_uuid();
  v_detective_join uuid := gen_random_uuid();
  v_secret_keeper_join uuid := gen_random_uuid();
  v_cycle uuid := gen_random_uuid();
  v_pairing uuid := gen_random_uuid();
  v_round uuid;
  v_count integer;
BEGIN
  IF (SELECT count(*) FROM public.room_catalog) <> 10 THEN
    RAISE EXCEPTION 'Phase 7 test requires exactly 10 room_catalog rows';
  END IF;

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) VALUES (
    v_teacher, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'phase7_teacher_' || replace(v_teacher::text, '-', '') || '@tests.local',
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
  );

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) VALUES
    (v_detective_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'phase7_detective_' || replace(v_detective_auth::text, '-', '') || '@tests.local',
     '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb, '{}'::jsonb, now(), now()),
    (v_secret_keeper_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'phase7_keeper_' || replace(v_secret_keeper_auth::text, '-', '') || '@tests.local',
     '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb, '{}'::jsonb, now(), now());

  INSERT INTO public.profiles (id, display_name, username)
  VALUES (v_teacher, 'Phase 7 Teacher', 'phase7_' || left(replace(v_teacher::text, '-', ''), 16))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.game_sessions (id, teacher_id, title, status, rules_version)
  VALUES (v_session, v_teacher, 'Phase 7 Controls Test', 'roster', 2);

  INSERT INTO public.session_students (id, session_id, display_name)
  VALUES
    (v_detective, v_session, 'Phase 7 Detective'),
    (v_secret_keeper, v_session, 'Phase 7 Secret Keeper');

  INSERT INTO public.session_access_codes (id, session_id, code_hash, created_by_teacher_id)
  VALUES (v_access_code, v_session, md5(v_session::text), v_teacher);

  INSERT INTO public.session_join_requests (
    id, session_id, session_student_id, access_code_id, status, claim_secret_hash
  ) VALUES
    (v_detective_join, v_session, v_detective, v_access_code, 'approved', md5(v_detective::text)),
    (v_secret_keeper_join, v_session, v_secret_keeper, v_access_code, 'approved', md5(v_secret_keeper::text));

  INSERT INTO public.student_sessions (
    id, session_id, session_student_id, join_request_id, auth_user_id, expires_at
  ) VALUES
    (v_detective_session, v_session, v_detective, v_detective_join, v_detective_auth, now() + interval '30 minutes'),
    (v_secret_keeper_session, v_session, v_secret_keeper, v_secret_keeper_join, v_secret_keeper_auth, now() + interval '30 minutes');

  INSERT INTO public.rotation_cycles (id, session_id, cycle_number, roster_locked_at)
  VALUES (v_cycle, v_session, 1, now());

  INSERT INTO public.cycle_pairings (
    id, cycle_id, round_number, detective_student_id, secret_keeper_student_id, status
  ) VALUES (v_pairing, v_cycle, 1, v_detective, v_secret_keeper, 'pending');

  UPDATE public.game_sessions SET status = 'scheduled' WHERE id = v_session;

  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

  v_round := public.start_round(v_session, gen_random_uuid());

  -- Atomic delta increments and direct edit/decrement all persist as exact integers.
  PERFORM public.set_question_count(v_round, NULL, 1);
  PERFORM public.set_question_count(v_round, NULL, 1);
  PERFORM public.set_question_count(v_round, NULL, -1);
  PERFORM public.set_question_count(v_round, 6, NULL);

  SELECT question_count INTO v_count FROM public.rounds WHERE id = v_round;
  IF v_count <> 6 THEN RAISE EXCEPTION 'Expected Question Counter 6, got %', v_count; END IF;

  BEGIN
    PERFORM public.set_question_count(v_round, -1, NULL);
    RAISE EXCEPTION 'Negative Question Counter unexpectedly succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Negative Question Counter unexpectedly succeeded' THEN RAISE; END IF;
  END;

  PERFORM public.pause_round(v_round);
  IF (SELECT status FROM public.rounds WHERE id = v_round) <> 'paused'
     OR (SELECT status FROM public.game_sessions WHERE id = v_session) <> 'paused' THEN
    RAISE EXCEPTION 'Pause must update both round and session status';
  END IF;

  BEGIN
    PERFORM public.set_question_count(v_round, NULL, 1);
    RAISE EXCEPTION 'Question Counter unexpectedly changed while paused';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Question Counter unexpectedly changed while paused' THEN RAISE; END IF;
  END;

  -- The Secret Keeper retains exactly one room while the round is paused.
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object(
      'sub', v_secret_keeper_auth::text,
      'role', 'authenticated',
      'student_session_id', v_secret_keeper_session::text,
      'session_student_id', v_secret_keeper::text,
      'game_session_id', v_session::text
    )::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_secret_keeper_auth::text, true);

  SELECT count(*) INTO v_count FROM public.secret_keeper_room();
  IF v_count <> 1 THEN RAISE EXCEPTION 'Paused Secret Keeper must retain access to exactly one room'; END IF;

  BEGIN
    PERFORM public.resume_round(v_round);
    RAISE EXCEPTION 'Secret Keeper unexpectedly resumed the round';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Secret Keeper unexpectedly resumed the round' THEN RAISE; END IF;
  END;

  RESET ROLE;

  -- A Detective also cannot resume a round or change the counter.
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object(
      'sub', v_detective_auth::text,
      'role', 'authenticated',
      'student_session_id', v_detective_session::text,
      'session_student_id', v_detective::text,
      'game_session_id', v_session::text
    )::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_detective_auth::text, true);

  BEGIN
    PERFORM public.resume_round(v_round);
    RAISE EXCEPTION 'Detective unexpectedly resumed the round';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Detective unexpectedly resumed the round' THEN RAISE; END IF;
  END;

  RESET ROLE;

  -- The owning teacher alone can resume and continue the counter.
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

  PERFORM public.resume_round(v_round);
  IF (SELECT status FROM public.rounds WHERE id = v_round) <> 'active'
     OR (SELECT status FROM public.game_sessions WHERE id = v_session) <> 'in_round' THEN
    RAISE EXCEPTION 'Resume must restore active/in_round statuses';
  END IF;

  PERFORM public.set_question_count(v_round, NULL, 1);
  IF (SELECT question_count FROM public.rounds WHERE id = v_round) <> 7 THEN
    RAISE EXCEPTION 'Counter must resume from its pre-pause value';
  END IF;

  PERFORM public.abandon_round(v_round);
  IF (SELECT status FROM public.rounds WHERE id = v_round) <> 'abandoned'
     OR (SELECT final_question_count FROM public.rounds WHERE id = v_round) IS NOT NULL
     OR (SELECT count(*) FROM public.participation_records WHERE round_id = v_round) <> 0
     OR (SELECT status FROM public.cycle_pairings WHERE id = v_pairing) <> 'pending' THEN
    RAISE EXCEPTION 'Teacher abandonment must release the pair without participation or score';
  END IF;
END;
$phase7$;

ROLLBACK;

SELECT 'PHASE 7 VERIFICATION PASSED' AS result;
