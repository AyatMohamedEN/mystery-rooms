-- Phase 5 verification: secure one-time Fisher-Yates + cyclic-shift schedule.
-- Run as postgres in Supabase SQL Editor. All fixture writes are rolled back.

BEGIN;

DO $$
DECLARE
  v_teacher uuid := '55555555-5555-4555-8555-555555555555';
  v_session uuid := '66666666-6666-4666-8666-666666666666';
  v_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
  v_c uuid := 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3';
  v_d uuid := 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4';
  v_e uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5';
  v_f uuid := 'ffffffff-ffff-4fff-8fff-fffffffffff6';
  v_g uuid := '77777777-7777-4777-8777-777777777777';
  v_h uuid := '88888888-8888-4888-8888-888888888888';
  v_count integer;
  v_distinct_detectives integer;
  v_distinct_secret_keepers integer;
  v_rounds integer;
BEGIN
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) VALUES (
    v_teacher,
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'phase5_schedule_teacher@tests.local',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ) ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, display_name, username)
  VALUES (v_teacher, 'Phase 5 Teacher', 'phase5_test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.game_sessions (id, teacher_id, title, status, rules_version)
  VALUES (v_session, v_teacher, 'Phase 5 Schedule Test', 'roster', 2);

  INSERT INTO public.session_students (id, session_id, display_name)
  VALUES
    (v_a, v_session, 'Student A'),
    (v_b, v_session, 'Student B'),
    (v_c, v_session, 'Student C'),
    (v_d, v_session, 'Student D'),
    (v_e, v_session, 'Student E'),
    (v_f, v_session, 'Student F'),
    (v_g, v_session, 'Student G'),
    (v_h, v_session, 'Student H');

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

  SELECT count(*) INTO v_count
  FROM public.lock_roster_and_build_schedule(v_session);

  IF v_count <> 8 THEN
    RAISE EXCEPTION 'Expected exactly 8 pairings; got %', v_count;
  END IF;

  SELECT
    count(DISTINCT detective_student_id),
    count(DISTINCT secret_keeper_student_id),
    count(*)
  INTO v_distinct_detectives, v_distinct_secret_keepers, v_rounds
  FROM public.cycle_pairings cp
  JOIN public.rotation_cycles rc ON rc.id = cp.cycle_id
  WHERE rc.session_id = v_session;

  IF v_rounds <> 8 OR v_distinct_detectives <> 8 OR v_distinct_secret_keepers <> 8 THEN
    RAISE EXCEPTION 'Schedule must have 8 unique Detectives, 8 unique Secret Keepers, and 8 rounds';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.cycle_pairings cp
    JOIN public.rotation_cycles rc ON rc.id = cp.cycle_id
    WHERE rc.session_id = v_session
      AND cp.detective_student_id = cp.secret_keeper_student_id
  ) THEN
    RAISE EXCEPTION 'A student cannot be paired with themselves';
  END IF;

  IF EXISTS (
    SELECT ss.id
    FROM public.session_students ss
    WHERE ss.session_id = v_session
      AND (
        (SELECT count(*) FROM public.cycle_pairings cp
         JOIN public.rotation_cycles rc ON rc.id = cp.cycle_id
         WHERE rc.session_id = v_session AND cp.detective_student_id = ss.id) <> 1
        OR
        (SELECT count(*) FROM public.cycle_pairings cp
         JOIN public.rotation_cycles rc ON rc.id = cp.cycle_id
         WHERE rc.session_id = v_session AND cp.secret_keeper_student_id = ss.id) <> 1
      )
  ) THEN
    RAISE EXCEPTION 'Every student must appear once in each role';
  END IF;

  IF (SELECT status FROM public.game_sessions WHERE id = v_session) <> 'scheduled' THEN
    RAISE EXCEPTION 'Session must transition to scheduled';
  END IF;

  IF (SELECT roster_locked_at FROM public.rotation_cycles WHERE session_id = v_session) IS NULL THEN
    RAISE EXCEPTION 'Roster must be locked';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.teacher_role_status trs
    WHERE trs.session_id = v_session
      AND trs.role_status <> 'not_completed'
  ) THEN
    RAISE EXCEPTION 'Role statuses must remain Not completed until a round starts';
  END IF;

  -- A second call must return the existing schedule, not generate another one.
  SELECT count(*) INTO v_count
  FROM public.lock_roster_and_build_schedule(v_session);
  IF v_count <> 8 OR (
    SELECT count(*) FROM public.cycle_pairings cp
    JOIN public.rotation_cycles rc ON rc.id = cp.cycle_id
    WHERE rc.session_id = v_session
  ) <> 8 THEN
    RAISE EXCEPTION 'Repeated call must return the same 8 pairings';
  END IF;

  -- A signed-in account without a teacher profile (including an ephemeral student)
  -- must not be able to invoke the teacher-only schedule operation.
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object(
      'sub', '99999999-9999-4999-8999-999999999999',
      'role', 'authenticated'
    )::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', '99999999-9999-4999-8999-999999999999', true);

  BEGIN
    PERFORM 1 FROM public.lock_roster_and_build_schedule(v_session);
    RAISE EXCEPTION 'Non-teacher schedule request unexpectedly succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Non-teacher schedule request unexpectedly succeeded' THEN
      RAISE;
    END IF;
  END;

  -- Roster edits must be blocked after schedule lock.
  BEGIN
    INSERT INTO public.session_students (session_id, display_name)
    VALUES (v_session, 'Late Student');
    RAISE EXCEPTION 'Roster modification unexpectedly succeeded after lock';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Roster modification unexpectedly succeeded after lock' THEN
      RAISE;
    END IF;
  END;
END;
$$;

ROLLBACK;

SELECT 'PHASE 5 VERIFICATION PASSED' AS result;
