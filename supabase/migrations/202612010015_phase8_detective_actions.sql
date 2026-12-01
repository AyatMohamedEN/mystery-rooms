-- Phase 8: Detective-only eliminations and sequential final guesses.
-- A correct first guess or the second guess completes the round atomically.
BEGIN;

CREATE OR REPLACE FUNCTION public.eliminate_room(
  p_round_id uuid,
  p_room_id uuid,
  p_request_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session_id uuid;
  v_round_status text;
  v_student_id uuid;
  v_elimination_id uuid;
BEGIN
  v_student_id := app_private.current_session_student_id();
  SELECT r.session_id INTO v_session_id FROM public.rounds r WHERE r.id = p_round_id;

  IF v_student_id IS NULL OR v_session_id IS NULL
     OR app_private.current_student_session_id() IS NULL
     OR NOT app_private.is_detective_for_round(p_round_id, true) THEN
    RAISE EXCEPTION 'Only the assigned Detective can eliminate rooms';
  END IF;

  SELECT gs.status INTO STRICT v_round_status
    FROM public.game_sessions gs
   WHERE gs.id = v_session_id
   FOR UPDATE;

  SELECT r.status INTO v_round_status
    FROM public.rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_round_status <> 'active' THEN
    RAISE EXCEPTION 'Rooms can be eliminated only during an active round';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.room_catalog rc WHERE rc.id = p_room_id) THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  SELECT e.id INTO v_elimination_id
    FROM public.eliminations e
   WHERE e.round_id = p_round_id
     AND e.room_id = p_room_id
     AND e.undone_at IS NULL;

  IF v_elimination_id IS NOT NULL THEN
    RETURN v_elimination_id;
  END IF;

  INSERT INTO public.eliminations (round_id, room_id, session_student_id)
  VALUES (p_round_id, p_room_id, v_student_id)
  RETURNING id INTO v_elimination_id;

  INSERT INTO public.game_events (
    session_id, round_id, event_type, actor_session_student_id, visibility, payload
  )
  VALUES (
    v_session_id, p_round_id, 'room_eliminated', v_student_id, 'detective',
    jsonb_build_object('room_id', p_room_id, 'request_id', p_request_id)
  );

  RETURN v_elimination_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.undo_elimination(p_round_id uuid, p_room_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session_id uuid;
  v_round_status text;
  v_student_id uuid;
BEGIN
  v_student_id := app_private.current_session_student_id();
  SELECT r.session_id INTO v_session_id FROM public.rounds r WHERE r.id = p_round_id;

  IF v_student_id IS NULL OR v_session_id IS NULL
     OR app_private.current_student_session_id() IS NULL
     OR NOT app_private.is_detective_for_round(p_round_id, true) THEN
    RAISE EXCEPTION 'Only the assigned Detective can undo eliminations';
  END IF;

  PERFORM 1 FROM public.game_sessions gs WHERE gs.id = v_session_id FOR UPDATE;
  SELECT r.status INTO v_round_status FROM public.rounds r WHERE r.id = p_round_id FOR UPDATE;

  IF v_round_status <> 'active' THEN
    RAISE EXCEPTION 'Eliminations can be undone only during an active round';
  END IF;

  UPDATE public.eliminations
     SET undone_at = now()
   WHERE round_id = p_round_id
     AND room_id = p_room_id
     AND undone_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active elimination exists for this room';
  END IF;

  INSERT INTO public.game_events (
    session_id, round_id, event_type, actor_session_student_id, visibility, payload
  )
  VALUES (
    v_session_id, p_round_id, 'room_elimination_undone', v_student_id, 'detective',
    jsonb_build_object('room_id', p_room_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_final_guess(p_round_id uuid, p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session_id uuid;
  v_student_id uuid;
  v_round public.rounds%ROWTYPE;
  v_secret_room_id uuid;
  v_attempt_count integer;
  v_attempt_number integer;
  v_is_correct boolean;
  v_completed boolean := false;
  v_outcome text := NULL;
  v_attempts_remaining integer;
  v_secret_keeper_id uuid;
BEGIN
  v_student_id := app_private.current_session_student_id();
  SELECT r.session_id INTO v_session_id FROM public.rounds r WHERE r.id = p_round_id;

  IF v_student_id IS NULL OR v_session_id IS NULL
     OR app_private.current_student_session_id() IS NULL
     OR NOT app_private.is_detective_for_round(p_round_id, true) THEN
    RAISE EXCEPTION 'Only the assigned Detective can submit a final guess';
  END IF;

  PERFORM 1 FROM public.game_sessions gs WHERE gs.id = v_session_id FOR UPDATE;
  SELECT * INTO v_round FROM public.rounds r WHERE r.id = p_round_id FOR UPDATE;

  IF v_round.status <> 'active' THEN
    RAISE EXCEPTION 'Final guesses are accepted only during an active round';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.room_catalog rc WHERE rc.id = p_room_id) THEN
    RAISE EXCEPTION 'Room not found';
  END IF;

  SELECT s.room_id INTO v_secret_room_id
    FROM public.secrets s
   WHERE s.round_id = p_round_id;

  IF v_secret_room_id IS NULL THEN
    RAISE EXCEPTION 'The secret room has not been assigned';
  END IF;

  SELECT count(*)::integer INTO v_attempt_count
    FROM public.final_guesses fg
   WHERE fg.round_id = p_round_id
     AND fg.session_student_id = v_student_id;

  IF v_attempt_count >= 2 THEN
    RAISE EXCEPTION 'No final guesses remain';
  END IF;

  IF v_attempt_count = 1 AND EXISTS (
    SELECT 1 FROM public.final_guesses fg
    WHERE fg.round_id = p_round_id
      AND fg.session_student_id = v_student_id
      AND fg.attempt_number = 1
      AND fg.is_correct
  ) THEN
    RAISE EXCEPTION 'A second guess is not allowed after a correct first guess';
  END IF;

  v_attempt_number := v_attempt_count + 1;
  v_is_correct := p_room_id = v_secret_room_id;

  INSERT INTO public.final_guesses (
    round_id, session_student_id, room_id, attempt_number, is_correct
  )
  VALUES (p_round_id, v_student_id, p_room_id, v_attempt_number, v_is_correct);

  v_attempts_remaining := CASE
    WHEN v_is_correct OR v_attempt_number = 2 THEN 0
    ELSE 1
  END;

  INSERT INTO public.game_events (
    session_id, round_id, event_type, actor_session_student_id, visibility, payload
  )
  VALUES (
    v_session_id, p_round_id, 'final_guess_recorded', v_student_id, 'detective',
    jsonb_build_object(
      'attempt_number', v_attempt_number,
      'room_id', p_room_id,
      'is_correct', v_is_correct,
      'attempts_remaining', v_attempts_remaining
    )
  );

  IF v_is_correct OR v_attempt_number = 2 THEN
    v_completed := true;
    v_outcome := CASE WHEN v_is_correct THEN 'detective_won' ELSE 'detective_lost' END;

    SELECT ra.session_student_id INTO v_secret_keeper_id
      FROM public.round_assignments ra
     WHERE ra.round_id = p_round_id
       AND ra.game_role = 'secret_keeper';

    UPDATE public.rounds
       SET status = 'completed',
           final_question_count = v_round.question_count,
           outcome = v_outcome,
           ended_at = now()
     WHERE id = p_round_id;

    UPDATE public.round_assignments
       SET assignment_status = 'completed'
     WHERE round_id = p_round_id
       AND assignment_status = 'active';

    UPDATE public.cycle_pairings
       SET status = 'satisfied'
     WHERE id = v_round.pairing_id
       AND status = 'in_progress';

    INSERT INTO public.participation_records (
      cycle_id, round_id, session_student_id, game_role
    )
    SELECT v_round.cycle_id, p_round_id, ra.session_student_id, ra.game_role
      FROM public.round_assignments ra
     WHERE ra.round_id = p_round_id
       AND ra.assignment_status = 'completed'
    ON CONFLICT DO NOTHING;

    UPDATE public.game_sessions
       SET status = CASE
         WHEN NOT EXISTS (
           SELECT 1 FROM public.cycle_pairings cp
           WHERE cp.cycle_id = v_round.cycle_id
             AND cp.status <> 'satisfied'
         ) THEN 'cycle_complete'
         ELSE 'between_rounds'
       END
     WHERE id = v_session_id;

    INSERT INTO public.game_events (
      session_id, round_id, event_type, actor_teacher_id, visibility, payload
    )
    VALUES (
      v_session_id, p_round_id, 'round_completed', NULL, 'teacher',
      jsonb_build_object('round_id', p_round_id, 'outcome', v_outcome)
    );

    INSERT INTO public.game_events (
      session_id, round_id, event_type, actor_session_student_id, visibility, payload
    )
    VALUES (
      v_session_id, p_round_id, 'secret_keeper_round_ended', v_secret_keeper_id, 'secret_keeper',
      jsonb_build_object('round_id', p_round_id, 'round_status', 'completed')
    );
  END IF;

  RETURN jsonb_build_object(
    'attempt_number', v_attempt_number,
    'is_correct', v_is_correct,
    'attempts_remaining', v_attempts_remaining,
    'round_completed', v_completed,
    'outcome', v_outcome
  );
END;
$$;

REVOKE ALL ON FUNCTION
  public.eliminate_room(uuid, uuid, uuid),
  public.undo_elimination(uuid, uuid),
  public.submit_final_guess(uuid, uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.eliminate_room(uuid, uuid, uuid),
  public.undo_elimination(uuid, uuid),
  public.submit_final_guess(uuid, uuid)
TO authenticated;

COMMIT;
