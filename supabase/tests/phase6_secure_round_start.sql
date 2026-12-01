-- Phase 6 verification: secure round creation, random secret assignment, and image access.
-- Run as postgres in Supabase SQL Editor. All fixture writes are rolled back.

BEGIN;

DO $$
DECLARE
  v_teacher uuid := '51515151-5151-4515-8515-515151515151';
  v_session uuid := '61616161-6161-4616-8616-616161616161';
  v_detective uuid := '71717171-7171-4717-8717-717171717171';
  v_secret_keeper uuid := '81818181-8181-4818-8818-818181818181';
  v_cycle uuid := '91919191-9191-4919-8919-919191919191';
  v_pairing uuid := 'a1a1a1a1-a1a1-41a1-81a1-a1a1a1a1a1a1';
  v_request uuid := 'b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1';
  v_round uuid;
  v_retry uuid;
  v_room_count integer;
  v_secret_count integer;
  v_assignment_count integer;
  v_room_key text;
  v_event_payload jsonb;
BEGIN
  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) VALUES (
    v_teacher,
    '00000000-0000-0000-0000-000000000000',
    'authenticated',
    'authenticated',
    'phase6_round_teacher@tests.local',
    '{"provider":"email","providers":["email"]}'::jsonb,
    '{}'::jsonb,
    now(),
    now()
  ) ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, display_name, username)
  VALUES (v_teacher, 'Phase 6 Teacher', 'phase6_test')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.game_sessions (id, teacher_id, title, status, rules_version)
  VALUES (v_session, v_teacher, 'Phase 6 Round Test', 'roster', 2);

  INSERT INTO public.session_students (id, session_id, display_name)
  VALUES
    (v_detective, v_session, 'Phase 6 Detective'),
    (v_secret_keeper, v_session, 'Phase 6 Secret Keeper');

  INSERT INTO public.rotation_cycles (id, session_id, cycle_number, roster_locked_at)
  VALUES (v_cycle, v_session, 1, now());

  INSERT INTO public.cycle_pairings (
    id, cycle_id, round_number, detective_student_id, secret_keeper_student_id, status
  ) VALUES (
    v_pairing, v_cycle, 1, v_detective, v_secret_keeper, 'pending'
  );

  UPDATE public.game_sessions
     SET status = 'scheduled'
   WHERE id = v_session;

  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text,
    true
  );
  PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

  SELECT count(*) INTO v_room_count FROM public.room_catalog;

  IF v_room_count = 0 THEN
    -- The production function must refuse to start before all ten rooms exist.
    BEGIN
      PERFORM public.start_round(v_session, v_request);
      RAISE EXCEPTION 'Start unexpectedly succeeded with an empty room catalog';
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM = 'Start unexpectedly succeeded with an empty room catalog' THEN
        RAISE;
      END IF;
      IF SQLERRM <> 'The room catalog must contain exactly 10 rooms' THEN
        RAISE EXCEPTION 'Unexpected empty-catalog error: %', SQLERRM;
      END IF;
    END;

    INSERT INTO public.room_catalog (id, sort_order, image_key, label)
    VALUES
      ('a0000000-0000-4000-8000-000000000001', 1, 'phase6-test/room-01.png', 'Room 1'),
      ('a0000000-0000-4000-8000-000000000002', 2, 'phase6-test/room-02.png', 'Room 2'),
      ('a0000000-0000-4000-8000-000000000003', 3, 'phase6-test/room-03.png', 'Room 3'),
      ('a0000000-0000-4000-8000-000000000004', 4, 'phase6-test/room-04.png', 'Room 4'),
      ('a0000000-0000-4000-8000-000000000005', 5, 'phase6-test/room-05.png', 'Room 5'),
      ('a0000000-0000-4000-8000-000000000006', 6, 'phase6-test/room-06.png', 'Room 6'),
      ('a0000000-0000-4000-8000-000000000007', 7, 'phase6-test/room-07.png', 'Room 7'),
      ('a0000000-0000-4000-8000-000000000008', 8, 'phase6-test/room-08.png', 'Room 8'),
      ('a0000000-0000-4000-8000-000000000009', 9, 'phase6-test/room-09.png', 'Room 9'),
      ('a0000000-0000-4000-8000-000000000010', 10, 'phase6-test/room-10.png', 'Room 10');
  ELSIF v_room_count <> 10 THEN
    RAISE EXCEPTION 'Test requires either zero or exactly ten catalog rows; found %', v_room_count;
  END IF;

  v_round := public.start_round(v_session, v_request);
  v_retry := public.start_round(v_session, v_request);

  IF v_round IS NULL OR v_retry IS DISTINCT FROM v_round THEN
    RAISE EXCEPTION 'Repeated start request must return the same round id';
  END IF;

  SELECT count(*) INTO v_secret_count
  FROM public.secrets
  WHERE round_id = v_round
    AND assignment_source = 'random';

  SELECT count(*) INTO v_assignment_count
  FROM public.round_assignments
  WHERE round_id = v_round
    AND assignment_status = 'active';

  IF v_secret_count <> 1 OR v_assignment_count <> 2 THEN
    RAISE EXCEPTION 'Expected exactly one random secret and two active assignments';
  END IF;

  IF (SELECT question_count FROM public.rounds WHERE id = v_round) <> 0 THEN
    RAISE EXCEPTION 'A new round must start with a question count of zero';
  END IF;

  IF (SELECT status FROM public.cycle_pairings WHERE id = v_pairing) <> 'in_progress'
     OR (SELECT status FROM public.game_sessions WHERE id = v_session) <> 'in_round' THEN
    RAISE EXCEPTION 'Pairing and session must transition to in-progress states';
  END IF;

  SELECT rc.image_key INTO v_room_key
  FROM public.secrets s
  JOIN public.room_catalog rc ON rc.id = s.room_id
  WHERE s.round_id = v_round;

  IF NOT app_private.can_read_room_image(v_room_key)
     OR app_private.can_read_room_image('not-a-room-catalog-object.png') THEN
    RAISE EXCEPTION 'Teacher image access must allow catalog images only';
  END IF;

  IF (SELECT count(*) FROM public.teacher_secret_room WHERE round_id = v_round) <> 1 THEN
    RAISE EXCEPTION 'Teacher secret view must return the selected room';
  END IF;

  SELECT payload INTO v_event_payload
  FROM public.game_events
  WHERE round_id = v_round
    AND event_type = 'round_started'
    AND visibility = 'teacher';

  IF v_event_payload ? 'room_id' THEN
    RAISE EXCEPTION 'Teacher round-start event must not carry the secret room id';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.game_events
    WHERE round_id = v_round
      AND event_type = 'secret_assigned'
      AND visibility = 'secret_keeper'
      AND payload ? 'room_id'
  ) THEN
    RAISE EXCEPTION 'Secret assignment must be sent only in the Secret Keeper event';
  END IF;

  IF has_function_privilege('anon', 'public.start_round(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous callers must not execute start_round';
  END IF;

  -- A non-teacher authenticated account must not start a round.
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
    PERFORM public.start_round(v_session, gen_random_uuid());
    RAISE EXCEPTION 'Non-teacher start unexpectedly succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Non-teacher start unexpectedly succeeded' THEN
      RAISE;
    END IF;
  END;
END;
$$;

ROLLBACK;

SELECT 'PHASE 6 VERIFICATION PASSED' AS result;
