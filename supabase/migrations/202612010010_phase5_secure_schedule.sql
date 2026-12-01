-- Phase 5: secure, one-time roster lock and shift-by-one schedule.
-- Uses pgcrypto-backed rejection sampling for an unbiased cryptographic Fisher-Yates shuffle.

BEGIN;

CREATE OR REPLACE FUNCTION public.lock_roster_and_build_schedule(p_session_id uuid)
RETURNS SETOF public.cycle_pairings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
  v_status text;
  v_cycle_id uuid;
  v_locked_at timestamptz;
  v_students uuid[];
  v_n integer;
  v_i integer;
  v_j integer;
  v_tmp uuid;
  v_bytes bytea;
  v_random bigint;
  v_limit bigint;
BEGIN
  v_teacher_id := auth.uid();

  IF v_teacher_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_teacher_id)
     OR app_private.current_session_student_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Teacher authentication required';
  END IF;

  -- Serialize concurrent schedule requests and all session lifecycle changes.
  SELECT gs.status
    INTO v_status
    FROM public.game_sessions gs
   WHERE gs.id = p_session_id
     AND gs.teacher_id = v_teacher_id
   FOR UPDATE;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Session not found or access denied';
  END IF;

  SELECT rc.id, rc.roster_locked_at
    INTO v_cycle_id, v_locked_at
    FROM public.rotation_cycles rc
   WHERE rc.session_id = p_session_id
   FOR UPDATE;

  IF v_cycle_id IS NULL THEN
    IF v_status <> 'roster' THEN
      RAISE EXCEPTION 'Session is not available for scheduling';
    END IF;
    INSERT INTO public.rotation_cycles (session_id, cycle_number)
    VALUES (p_session_id, 1)
    RETURNING id INTO v_cycle_id;
  END IF;

  -- Idempotency: once locked, every call returns the exact persisted schedule.
  IF v_locked_at IS NOT NULL OR v_status <> 'roster' THEN
    RETURN QUERY
      SELECT cp.*
        FROM public.cycle_pairings cp
       WHERE cp.cycle_id = v_cycle_id
       ORDER BY cp.round_number;
    RETURN;
  END IF;

  SELECT array_agg(ss.id ORDER BY ss.added_at, ss.id)
    INTO v_students
    FROM public.session_students ss
   WHERE ss.session_id = p_session_id;

  v_n := COALESCE(array_length(v_students, 1), 0);
  IF v_n < 2 THEN
    RAISE EXCEPTION 'At least 2 students are required to build a schedule';
  END IF;

  -- Fisher-Yates with unbiased 32-bit rejection sampling from pgcrypto bytes.
  FOR v_i IN REVERSE v_n..2 LOOP
    v_limit := (4294967296 / v_i) * v_i;
    LOOP
      v_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
      v_random :=
          get_byte(v_bytes, 0)::bigint * 16777216
        + get_byte(v_bytes, 1)::bigint * 65536
        + get_byte(v_bytes, 2)::bigint * 256
        + get_byte(v_bytes, 3)::bigint;
      EXIT WHEN v_random < v_limit;
    END LOOP;
    v_j := (v_random % v_i)::integer + 1;
    v_tmp := v_students[v_i];
    v_students[v_i] := v_students[v_j];
    v_students[v_j] := v_tmp;
  END LOOP;

  -- Cyclic shift guarantees every student receives each role exactly once
  -- and no student is paired with themselves.
  FOR v_i IN 1..v_n LOOP
    INSERT INTO public.cycle_pairings (
      cycle_id,
      round_number,
      detective_student_id,
      secret_keeper_student_id,
      status
    )
    VALUES (
      v_cycle_id,
      v_i,
      v_students[v_i],
      v_students[(v_i % v_n) + 1],
      'pending'
    );
  END LOOP;

  UPDATE public.rotation_cycles
     SET roster_locked_at = now()
   WHERE id = v_cycle_id
     AND roster_locked_at IS NULL;

  UPDATE public.game_sessions
     SET status = 'scheduled'
   WHERE id = p_session_id
     AND status = 'roster';

  RETURN QUERY
    SELECT cp.*
      FROM public.cycle_pairings cp
     WHERE cp.cycle_id = v_cycle_id
     ORDER BY cp.round_number;
END;
$$;

REVOKE ALL ON FUNCTION public.lock_roster_and_build_schedule(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lock_roster_and_build_schedule(uuid) TO authenticated;

COMMIT;
