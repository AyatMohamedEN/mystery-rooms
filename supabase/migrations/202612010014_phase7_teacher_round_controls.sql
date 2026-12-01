-- Phase 7: teacher round lifecycle controls and atomic Question Counter.
BEGIN;

CREATE OR REPLACE FUNCTION public.pause_round(p_round_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session_id uuid;
  v_session_status text;
  v_round_status text;
BEGIN
  SELECT r.session_id
    INTO v_session_id
    FROM public.rounds r
   WHERE r.id = p_round_id;

  IF v_session_id IS NULL
     OR app_private.current_teacher_id() IS NULL
     OR app_private.current_session_student_id() IS NOT NULL
     OR NOT app_private.is_session_teacher(v_session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can pause this round';
  END IF;

  SELECT gs.status INTO v_session_status
    FROM public.game_sessions gs
   WHERE gs.id = v_session_id
   FOR UPDATE;

  SELECT r.status INTO v_round_status
    FROM public.rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_session_status <> 'in_round' OR v_round_status <> 'active' THEN
    RAISE EXCEPTION 'Only an active round can be paused';
  END IF;

  UPDATE public.rounds SET status = 'paused' WHERE id = p_round_id;
  UPDATE public.game_sessions SET status = 'paused' WHERE id = v_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.resume_round(p_round_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session_id uuid;
  v_session_status text;
  v_round_status text;
BEGIN
  SELECT r.session_id
    INTO v_session_id
    FROM public.rounds r
   WHERE r.id = p_round_id;

  IF v_session_id IS NULL
     OR app_private.current_teacher_id() IS NULL
     OR app_private.current_session_student_id() IS NOT NULL
     OR NOT app_private.is_session_teacher(v_session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can resume this round';
  END IF;

  SELECT gs.status INTO v_session_status
    FROM public.game_sessions gs
   WHERE gs.id = v_session_id
   FOR UPDATE;

  SELECT r.status INTO v_round_status
    FROM public.rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_session_status <> 'paused' OR v_round_status <> 'paused' THEN
    RAISE EXCEPTION 'Only a paused round can be resumed';
  END IF;

  UPDATE public.rounds SET status = 'active' WHERE id = p_round_id;
  UPDATE public.game_sessions SET status = 'in_round' WHERE id = v_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_question_count(
  p_round_id uuid,
  p_question_count integer DEFAULT NULL,
  p_delta integer DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session_id uuid;
  v_session_status text;
  v_round public.rounds%ROWTYPE;
  v_new_count integer;
BEGIN
  IF (p_question_count IS NULL) = (p_delta IS NULL) THEN
    RAISE EXCEPTION 'Provide either a direct question count or a delta';
  END IF;
  IF p_question_count IS NOT NULL AND p_question_count < 0 THEN
    RAISE EXCEPTION 'Question count cannot be negative';
  END IF;

  SELECT r.session_id
    INTO v_session_id
    FROM public.rounds r
   WHERE r.id = p_round_id;

  IF v_session_id IS NULL
     OR app_private.current_teacher_id() IS NULL
     OR app_private.current_session_student_id() IS NOT NULL
     OR NOT app_private.is_session_teacher(v_session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can change the Question Counter';
  END IF;

  SELECT gs.status INTO v_session_status
    FROM public.game_sessions gs
   WHERE gs.id = v_session_id
   FOR UPDATE;

  SELECT * INTO v_round
    FROM public.rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_session_status <> 'in_round' OR v_round.status <> 'active' THEN
    RAISE EXCEPTION 'The Question Counter is enabled only during an active round';
  END IF;

  IF p_delta IS NOT NULL THEN
    v_new_count := v_round.question_count + p_delta;
  ELSE
    v_new_count := p_question_count;
  END IF;

  IF v_new_count < 0 THEN
    RAISE EXCEPTION 'Question count cannot be negative';
  END IF;

  UPDATE public.rounds
     SET question_count = v_new_count
   WHERE id = p_round_id;

  INSERT INTO public.game_events (
    session_id, round_id, event_type, actor_teacher_id, visibility, payload
  )
  VALUES (
    v_session_id,
    p_round_id,
    'question_count_changed',
    app_private.current_teacher_id(),
    'teacher',
    jsonb_build_object('question_count', v_new_count)
  );

  RETURN v_new_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.abandon_round(p_round_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_session_id uuid;
  v_session_status text;
  v_round public.rounds%ROWTYPE;
BEGIN
  SELECT r.session_id
    INTO v_session_id
    FROM public.rounds r
   WHERE r.id = p_round_id;

  IF v_session_id IS NULL
     OR app_private.current_teacher_id() IS NULL
     OR app_private.current_session_student_id() IS NOT NULL
     OR NOT app_private.is_session_teacher(v_session_id) THEN
    RAISE EXCEPTION 'Only the owning teacher can abandon this round';
  END IF;

  SELECT gs.status INTO v_session_status
    FROM public.game_sessions gs
   WHERE gs.id = v_session_id
   FOR UPDATE;

  SELECT * INTO v_round
    FROM public.rounds r
   WHERE r.id = p_round_id
   FOR UPDATE;

  IF v_session_status NOT IN ('in_round', 'paused')
     OR v_round.status NOT IN ('active', 'paused') THEN
    RAISE EXCEPTION 'Only an active or paused round can be abandoned';
  END IF;

  UPDATE public.rounds
     SET status = 'abandoned',
         final_question_count = NULL,
         outcome = NULL,
         ended_at = now()
   WHERE id = p_round_id;

  UPDATE public.round_assignments
     SET assignment_status = 'released',
         released_at = now()
   WHERE round_id = p_round_id
     AND assignment_status = 'active';

  UPDATE public.cycle_pairings
     SET status = 'pending'
   WHERE id = v_round.pairing_id
     AND status = 'in_progress';

  UPDATE public.game_sessions
     SET status = 'between_rounds'
   WHERE id = v_session_id;

  INSERT INTO public.game_events (
    session_id, round_id, event_type, actor_teacher_id, visibility, payload
  )
  VALUES
    (
      v_session_id, p_round_id, 'round_abandoned',
      app_private.current_teacher_id(), 'teacher',
      jsonb_build_object('round_id', p_round_id, 'pairing_id', v_round.pairing_id)
    ),
    (
      v_session_id, p_round_id, 'secret_keeper_round_ended',
      app_private.current_teacher_id(), 'secret_keeper',
      jsonb_build_object('round_id', p_round_id, 'round_status', 'abandoned')
    );
END;
$$;

REVOKE ALL ON FUNCTION
  public.pause_round(uuid),
  public.resume_round(uuid),
  public.set_question_count(uuid, integer, integer),
  public.abandon_round(uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.pause_round(uuid),
  public.resume_round(uuid),
  public.set_question_count(uuid, integer, integer),
  public.abandon_round(uuid)
TO authenticated;

COMMIT;
