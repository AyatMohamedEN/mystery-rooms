-- Phase 10 verification: correct/wrong guess completion, role history, and abandoned replay.
-- Run as postgres in Supabase SQL Editor. All fixture writes are rolled back.
-- Requires the real ten-row room catalog, which is already provisioned in the project.

BEGIN;

DO $$
DECLARE
  v_scenario integer;
  v_teacher uuid;
  v_session uuid;
  v_detective uuid;
  v_secret_keeper uuid;
  v_detective_auth uuid;
  v_secret_keeper_auth uuid;
  v_detective_session uuid;
  v_secret_keeper_session uuid;
  v_access_code uuid;
  v_detective_join_request uuid;
  v_secret_keeper_join_request uuid;
  v_cycle uuid;
  v_pairing uuid;
  v_round uuid;
  v_replay uuid;
  v_request uuid;
  v_secret_room uuid;
  v_wrong_room uuid;
  v_wrong_room_2 uuid;
  v_result jsonb;
  v_count integer;
  v_expected_outcome text;
BEGIN
  IF (SELECT count(*) FROM public.room_catalog) <> 10 THEN
    RAISE EXCEPTION 'Phase 10 tests require exactly 10 room_catalog rows';
  END IF;

  FOR v_scenario IN 1..4 LOOP
    v_teacher := gen_random_uuid();
    v_session := gen_random_uuid();
    v_detective := gen_random_uuid();
    v_secret_keeper := gen_random_uuid();
    v_detective_auth := gen_random_uuid();
    v_secret_keeper_auth := gen_random_uuid();
    v_detective_session := gen_random_uuid();
    v_secret_keeper_session := gen_random_uuid();
    v_access_code := gen_random_uuid();
    v_detective_join_request := gen_random_uuid();
    v_secret_keeper_join_request := gen_random_uuid();
    v_cycle := gen_random_uuid();
    v_pairing := gen_random_uuid();
    v_request := gen_random_uuid();

    INSERT INTO auth.users (
      id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at
    ) VALUES (
      v_teacher,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'phase10_' || v_scenario || '_' || replace(v_teacher::text, '-', '') || '@tests.local',
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      now(),
      now()
    );

    INSERT INTO auth.users (
      id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at
    ) VALUES
      (
        v_detective_auth,
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        'phase10_detective_' || replace(v_detective_auth::text, '-', '') || '@tests.local',
        '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb,
        '{}'::jsonb,
        now(),
        now()
      ),
      (
        v_secret_keeper_auth,
        '00000000-0000-0000-0000-000000000000',
        'authenticated',
        'authenticated',
        'phase10_keeper_' || replace(v_secret_keeper_auth::text, '-', '') || '@tests.local',
        '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb,
        '{}'::jsonb,
        now(),
        now()
      );

    INSERT INTO public.profiles (id, display_name, username)
    VALUES (
      v_teacher,
      'Phase 10 Teacher ' || v_scenario,
      'phase10_' || v_scenario || '_' || left(replace(v_teacher::text, '-', ''), 12)
    ) ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.game_sessions (id, teacher_id, title, status, rules_version)
    VALUES (v_session, v_teacher, 'Phase 10 Scenario ' || v_scenario, 'roster', 2);

    INSERT INTO public.session_students (id, session_id, display_name)
    VALUES
      (v_detective, v_session, 'Phase 10 Detective ' || v_scenario),
      (v_secret_keeper, v_session, 'Phase 10 Secret Keeper ' || v_scenario);

    INSERT INTO public.session_access_codes (
      id, session_id, code_hash, created_by_teacher_id
    ) VALUES (
      v_access_code, v_session, md5(v_session::text), v_teacher
    );

    INSERT INTO public.session_join_requests (
      id, session_id, session_student_id, access_code_id, status, claim_secret_hash
    ) VALUES
      (v_detective_join_request, v_session, v_detective, v_access_code, 'approved', md5(v_detective::text)),
      (v_secret_keeper_join_request, v_session, v_secret_keeper, v_access_code, 'approved', md5(v_secret_keeper::text));

    INSERT INTO public.student_sessions (
      id, session_id, session_student_id, join_request_id, auth_user_id, expires_at
    ) VALUES
      (v_detective_session, v_session, v_detective, v_detective_join_request, v_detective_auth, now() + interval '30 minutes'),
      (v_secret_keeper_session, v_session, v_secret_keeper, v_secret_keeper_join_request, v_secret_keeper_auth, now() + interval '30 minutes');

    INSERT INTO public.rotation_cycles (id, session_id, cycle_number, roster_locked_at)
    VALUES (v_cycle, v_session, 1, now());

    INSERT INTO public.cycle_pairings (
      id, cycle_id, round_number, detective_student_id, secret_keeper_student_id, status
    ) VALUES (
      v_pairing, v_cycle, 1, v_detective, v_secret_keeper, 'pending'
    );

    UPDATE public.game_sessions SET status = 'scheduled' WHERE id = v_session;

    -- Trusted teacher identity for start, counter updates, and abandonment.
    PERFORM set_config(
      'request.jwt.claims',
      jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text,
      true
    );
    PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

    v_round := public.start_round(v_session, v_request);
    PERFORM public.set_question_count(v_round, 7, NULL);

    SELECT s.room_id INTO v_secret_room
    FROM public.secrets s WHERE s.round_id = v_round;

    SELECT rc.id INTO v_wrong_room
    FROM public.room_catalog rc
    WHERE rc.id <> v_secret_room
    ORDER BY rc.sort_order
    LIMIT 1;

    SELECT rc.id INTO v_wrong_room_2
    FROM public.room_catalog rc
    WHERE rc.id NOT IN (v_secret_room, v_wrong_room)
    ORDER BY rc.sort_order
    LIMIT 1;

    -- Switch to the trusted Detective claims. Identity is taken from JWT claims,
    -- not from a client-supplied student id argument.
    PERFORM set_config(
      'request.jwt.claims',
      jsonb_build_object(
        'sub', v_detective_auth::text,
        'role', 'authenticated',
        'student_session_id', v_detective_session::text,
        'session_student_id', v_detective::text,
        'game_session_id', v_session::text
      )::text,
      true
    );
    PERFORM set_config('request.jwt.claim.sub', v_detective_auth::text, true);

    IF v_scenario = 1 THEN
      -- Correct first guess: immediate win, no second guess.
      v_result := public.submit_final_guess(v_round, v_secret_room);
      IF NOT (v_result->>'is_correct')::boolean
         OR NOT (v_result->>'round_completed')::boolean
         OR v_result->>'outcome' <> 'detective_won'
         OR (v_result->>'attempts_remaining')::integer <> 0 THEN
        RAISE EXCEPTION 'Correct first guess did not complete as a win: %', v_result;
      END IF;
      v_expected_outcome := 'detective_won';

    ELSIF v_scenario = 2 THEN
      -- Incorrect first, correct second: the first attempt remains active.
      v_result := public.submit_final_guess(v_round, v_wrong_room);
      IF (v_result->>'is_correct')::boolean
         OR (v_result->>'round_completed')::boolean
         OR (v_result->>'attempts_remaining')::integer <> 1
         OR (SELECT status FROM public.rounds WHERE id = v_round) <> 'active'
         OR (SELECT count(*) FROM public.participation_records WHERE round_id = v_round) <> 0 THEN
        RAISE EXCEPTION 'Incorrect first guess must leave the round active: %', v_result;
      END IF;

      v_result := public.submit_final_guess(v_round, v_secret_room);
      IF NOT (v_result->>'is_correct')::boolean
         OR NOT (v_result->>'round_completed')::boolean
         OR v_result->>'outcome' <> 'detective_won' THEN
        RAISE EXCEPTION 'Correct second guess did not complete as a win: %', v_result;
      END IF;
      v_expected_outcome := 'detective_won';

    ELSIF v_scenario = 3 THEN
      -- Two incorrect guesses: loss, and a third guess is rejected.
      v_result := public.submit_final_guess(v_round, v_wrong_room);
      IF (v_result->>'round_completed')::boolean
         OR (v_result->>'attempts_remaining')::integer <> 1 THEN
        RAISE EXCEPTION 'Incorrect first guess did not leave one attempt: %', v_result;
      END IF;

      v_result := public.submit_final_guess(v_round, v_wrong_room_2);
      IF (v_result->>'is_correct')::boolean
         OR NOT (v_result->>'round_completed')::boolean
         OR v_result->>'outcome' <> 'detective_lost' THEN
        RAISE EXCEPTION 'Incorrect second guess did not complete as a loss: %', v_result;
      END IF;

      BEGIN
        PERFORM public.submit_final_guess(v_round, v_secret_room);
        RAISE EXCEPTION 'A third guess unexpectedly succeeded';
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM = 'A third guess unexpectedly succeeded' THEN
          RAISE;
        END IF;
      END;
      v_expected_outcome := 'detective_lost';

    ELSE
      -- Abandonment leaves no participation/score; replay starts clean.
      PERFORM public.eliminate_room(v_round, v_wrong_room, gen_random_uuid());

      PERFORM set_config(
        'request.jwt.claims',
        jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text,
        true
      );
      PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

      PERFORM public.abandon_round(v_round);

      IF (SELECT status FROM public.rounds WHERE id = v_round) <> 'abandoned'
         OR (SELECT final_question_count FROM public.rounds WHERE id = v_round) IS NOT NULL
         OR (SELECT count(*) FROM public.participation_records WHERE round_id = v_round) <> 0
         OR (SELECT status FROM public.cycle_pairings WHERE id = v_pairing) <> 'pending'
         OR (SELECT count(*) FROM public.round_assignments WHERE round_id = v_round AND assignment_status = 'released') <> 2
         OR (SELECT count(*) FROM public.game_events WHERE round_id = v_round AND event_type = 'secret_keeper_round_ended' AND visibility = 'secret_keeper' AND payload->>'round_status' = 'abandoned') <> 1 THEN
        RAISE EXCEPTION 'Abandonment did not preserve a clean, unscored audit record';
      END IF;

      IF EXISTS (
        SELECT 1 FROM public.teacher_role_status
        WHERE session_id = v_session AND role_status <> 'not_completed'
      ) THEN
        RAISE EXCEPTION 'Abandoned assignments must return to Not completed';
      END IF;

      v_replay := public.start_round(v_session, gen_random_uuid());
      IF v_replay IS NULL OR v_replay = v_round THEN
        RAISE EXCEPTION 'Replay must create a new round attempt';
      END IF;

      IF (SELECT question_count FROM public.rounds WHERE id = v_replay) <> 0
         OR (SELECT count(*) FROM public.eliminations WHERE round_id = v_replay AND undone_at IS NULL) <> 0
         OR (SELECT count(*) FROM public.final_guesses WHERE round_id = v_replay) <> 0
         OR (SELECT count(*) FROM public.round_assignments WHERE round_id = v_replay AND assignment_status = 'active') <> 2
         OR (SELECT status FROM public.cycle_pairings WHERE id = v_pairing) <> 'in_progress'
         OR (SELECT count(*) FROM public.secrets WHERE round_id = v_replay AND assignment_source = 'random') <> 1 THEN
        RAISE EXCEPTION 'Replay did not start with a fresh counter, marks, guesses, assignments, and secret';
      END IF;

      IF (SELECT count(*) FROM public.participation_records WHERE round_id IN (v_round, v_replay)) <> 0 THEN
        RAISE EXCEPTION 'Abandoned attempt must not create participation or score';
      END IF;

      CONTINUE;
    END IF;

    -- All normal completion paths record exactly two completed roles and freeze
    -- the exact Question Counter value at the time of the final guess.
    IF (SELECT status FROM public.rounds WHERE id = v_round) <> 'completed'
       OR (SELECT final_question_count FROM public.rounds WHERE id = v_round) <> 7
       OR (SELECT outcome FROM public.rounds WHERE id = v_round) <> v_expected_outcome
       OR (SELECT count(*) FROM public.participation_records WHERE round_id = v_round) <> 2
       OR (SELECT count(*) FROM public.round_assignments WHERE round_id = v_round AND assignment_status = 'completed') <> 2
       OR (SELECT status FROM public.cycle_pairings WHERE id = v_pairing) <> 'satisfied'
       OR (SELECT status FROM public.game_sessions WHERE id = v_session) <> 'cycle_complete' THEN
      RAISE EXCEPTION 'Completed round did not freeze score and complete both role assignments';
    END IF;

    IF (SELECT count(*) FROM public.participation_records WHERE round_id = v_round AND game_role = 'detective') <> 1
       OR (SELECT count(*) FROM public.participation_records WHERE round_id = v_round AND game_role = 'secret_keeper') <> 1 THEN
      RAISE EXCEPTION 'Completed round must record one participation row for each role';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.teacher_role_status
      WHERE session_id = v_session AND session_student_id = v_detective
        AND game_role = 'detective' AND role_status = 'completed'
    ) OR NOT EXISTS (
      SELECT 1 FROM public.teacher_role_status
      WHERE session_id = v_session AND session_student_id = v_secret_keeper
        AND game_role = 'secret_keeper' AND role_status = 'completed'
    ) THEN
      RAISE EXCEPTION 'Both students must become Completed for the role they played';
    END IF;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'detective_result'
        AND column_name IN ('final_question_count', 'secret_room_id')
    ) THEN
      RAISE EXCEPTION 'detective_result must not expose the score total or secret room id';
    END IF;

    IF (SELECT count(*) FROM public.game_events
        WHERE round_id = v_round AND event_type = 'secret_keeper_round_ended'
          AND visibility = 'secret_keeper'
          AND payload->>'round_status' = 'completed') <> 1 THEN
      RAISE EXCEPTION 'Secret Keeper must receive one safe completion event';
    END IF;
  END LOOP;
END;
$$;

ROLLBACK;

SELECT 'PHASE 10 VERIFICATION PASSED' AS result;
