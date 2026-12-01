-- Phase 6: secure round creation, secret selection, and private room-image access.
-- The 10 image files and room_catalog rows are intentionally not seeded until supplied.

BEGIN;

-- Idempotency key for start_round retries. Scoped to one classroom session.
ALTER TABLE public.rounds
  ADD COLUMN IF NOT EXISTS start_request_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_rounds_session_start_request
  ON public.rounds (session_id, start_request_id)
  WHERE start_request_id IS NOT NULL;

-- A single private bucket holds the ten room images. No client upload policy is added.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'room-images',
  'room-images',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Internal authorization predicate used by Storage RLS. The Secret Keeper never
-- receives direct SELECT on room_catalog or secrets.
CREATE OR REPLACE FUNCTION app_private.can_read_room_image(p_image_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    p_image_key IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.room_catalog catalog_room
      WHERE catalog_room.image_key = p_image_key
    )
    AND (
      EXISTS (
        SELECT 1
        FROM public.game_sessions gs
        JOIN public.rounds r ON r.session_id = gs.id
        WHERE app_private.is_session_teacher(gs.id)
          AND r.status IN ('active', 'paused')
      )
      OR EXISTS (
        SELECT 1
        FROM public.round_assignments ra
        JOIN public.rounds r ON r.id = ra.round_id
        JOIN public.session_students ss ON ss.id = ra.session_student_id
        JOIN public.room_catalog rc ON rc.image_key = p_image_key
          AND ra.session_student_id = app_private.current_session_student_id()
          AND ss.session_id = app_private.current_student_session_id()
          AND r.session_id = ss.session_id
          AND ra.game_role = 'detective'
          AND ra.assignment_status = 'active'
          AND r.status IN ('active', 'paused')
      )
      OR EXISTS (
        SELECT 1
        FROM public.round_assignments ra
        JOIN public.rounds r ON r.id = ra.round_id
        JOIN public.session_students ss ON ss.id = ra.session_student_id
        JOIN public.secrets s ON s.round_id = r.id
        JOIN public.room_catalog rc ON rc.id = s.room_id
        WHERE rc.image_key = p_image_key
          AND ra.session_student_id = app_private.current_session_student_id()
          AND ss.session_id = app_private.current_student_session_id()
          AND r.session_id = ss.session_id
          AND ra.game_role = 'secret_keeper'
          AND ra.assignment_status = 'active'
          AND r.status IN ('active', 'paused')
      )
    );
$$;

REVOKE ALL ON FUNCTION app_private.can_read_room_image(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.can_read_room_image(text) TO authenticated;

DROP POLICY IF EXISTS room_images_select_authorized ON storage.objects;
CREATE POLICY room_images_select_authorized
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'room-images'
    AND app_private.can_read_room_image(name)
  );

-- Keep the Detective inventory view subject to the caller's RLS and active seat.
CREATE OR REPLACE VIEW public.detective_room_board
WITH (security_invoker = true)
AS
SELECT
  app_private.current_active_detective_round_id() AS round_id,
  rc.id AS room_id,
  rc.sort_order,
  rc.label,
  rc.image_key,
  EXISTS (
    SELECT 1
    FROM public.eliminations e
    WHERE e.round_id = app_private.current_active_detective_round_id()
      AND e.room_id = rc.id
      AND e.undone_at IS NULL
  ) AS is_eliminated
FROM public.room_catalog rc
WHERE app_private.current_active_detective_round_id() IS NOT NULL
  AND app_private.is_active_or_paused_detective();

-- Teacher-only secret projection; no student can use this view.
CREATE OR REPLACE VIEW public.teacher_secret_room
WITH (security_invoker = true)
AS
SELECT
  r.session_id,
  r.id AS round_id,
  rc.id AS room_id,
  rc.sort_order,
  rc.label,
  rc.image_key
FROM public.rounds r
JOIN public.secrets s ON s.round_id = r.id
JOIN public.room_catalog rc ON rc.id = s.room_id
WHERE app_private.is_session_teacher(r.session_id)
  AND r.status IN ('active', 'paused');

GRANT SELECT ON public.detective_room_board, public.teacher_secret_room TO authenticated;

-- Replace the Phase 2 placeholder with the trusted, atomic round-start operation.
CREATE OR REPLACE FUNCTION public.start_round(
  p_session_id uuid,
  p_request_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
  v_session_status text;
  v_cycle_id uuid;
  v_pairing_id uuid;
  v_detective_id uuid;
  v_secret_keeper_id uuid;
  v_round_id uuid;
  v_existing_round_id uuid;
  v_room_id uuid;
  v_room_count integer;
  v_bytes bytea;
  v_random bigint;
  v_limit bigint := 4294967290; -- floor(2^32 / 10) * 10
  v_index integer;
BEGIN
  v_teacher_id := auth.uid();

  IF v_teacher_id IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM public.profiles p WHERE p.id = v_teacher_id
     )
     OR app_private.current_session_student_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Teacher authentication required';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'A start request id is required';
  END IF;

  -- Serialize all round starts and lifecycle changes for this session.
  SELECT gs.status
    INTO v_session_status
    FROM public.game_sessions gs
   WHERE gs.id = p_session_id
     AND gs.teacher_id = v_teacher_id
   FOR UPDATE;

  IF v_session_status IS NULL THEN
    RAISE EXCEPTION 'Session not found or access denied';
  END IF;

  -- A retried request returns the original round even after it has started.
  SELECT r.id
    INTO v_existing_round_id
    FROM public.rounds r
   WHERE r.session_id = p_session_id
     AND r.start_request_id = p_request_id;

  IF v_existing_round_id IS NOT NULL THEN
    RETURN v_existing_round_id;
  END IF;

  IF v_session_status NOT IN ('scheduled', 'between_rounds') THEN
    RAISE EXCEPTION 'Session is not ready to start a round';
  END IF;

  SELECT rc.id
    INTO v_cycle_id
    FROM public.rotation_cycles rc
   WHERE rc.session_id = p_session_id
     AND rc.roster_locked_at IS NOT NULL
   FOR UPDATE;

  IF v_cycle_id IS NULL THEN
    RAISE EXCEPTION 'A locked rotation schedule is required';
  END IF;

  SELECT count(*)
    INTO v_room_count
    FROM public.room_catalog;

  IF v_room_count <> 10
     OR (SELECT min(sort_order) FROM public.room_catalog) <> 1
     OR (SELECT max(sort_order) FROM public.room_catalog) <> 10 THEN
    RAISE EXCEPTION 'The room catalog must contain exactly 10 rooms';
  END IF;

  SELECT cp.id, cp.detective_student_id, cp.secret_keeper_student_id
    INTO v_pairing_id, v_detective_id, v_secret_keeper_id
    FROM public.cycle_pairings cp
   WHERE cp.cycle_id = v_cycle_id
     AND cp.status = 'pending'
   ORDER BY cp.round_number
   LIMIT 1
   FOR UPDATE;

  IF v_pairing_id IS NULL THEN
    RAISE EXCEPTION 'No pending round remains in this cycle';
  END IF;

  -- Uniform 32-bit rejection sampling avoids modulo bias for 10 rooms.
  LOOP
    v_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    v_random :=
        pg_catalog.get_byte(v_bytes, 0)::bigint * 16777216
      + pg_catalog.get_byte(v_bytes, 1)::bigint * 65536
      + pg_catalog.get_byte(v_bytes, 2)::bigint * 256
      + pg_catalog.get_byte(v_bytes, 3)::bigint;
    EXIT WHEN v_random < v_limit;
  END LOOP;
  v_index := (v_random % 10)::integer;

  SELECT rc.id
    INTO v_room_id
    FROM public.room_catalog rc
   ORDER BY rc.sort_order
   OFFSET v_index
   LIMIT 1;

  INSERT INTO public.rounds (
    session_id,
    cycle_id,
    pairing_id,
    status,
    question_count,
    start_request_id
  )
  VALUES (
    p_session_id,
    v_cycle_id,
    v_pairing_id,
    'active',
    0,
    p_request_id
  )
  RETURNING id INTO v_round_id;

  INSERT INTO public.round_assignments (
    round_id, session_student_id, game_role, assignment_status
  )
  VALUES
    (v_round_id, v_detective_id, 'detective', 'active'),
    (v_round_id, v_secret_keeper_id, 'secret_keeper', 'active');

  INSERT INTO public.secrets (round_id, room_id, assignment_source)
  VALUES (v_round_id, v_room_id, 'random');

  UPDATE public.cycle_pairings
     SET status = 'in_progress'
   WHERE id = v_pairing_id
     AND status = 'pending';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The next pairing is no longer pending';
  END IF;

  UPDATE public.game_sessions
     SET status = 'in_round',
         started_at = COALESCE(started_at, now())
   WHERE id = p_session_id;

  INSERT INTO public.game_events (
    session_id, round_id, event_type, actor_teacher_id, visibility, payload
  )
  VALUES (
    p_session_id,
    v_round_id,
    'round_started',
    v_teacher_id,
    'teacher',
    jsonb_build_object(
      'round_id', v_round_id,
      'pairing_id', v_pairing_id,
      'detective_student_id', v_detective_id,
      'secret_keeper_student_id', v_secret_keeper_id
    )
  );

  INSERT INTO public.game_events (
    session_id, round_id, event_type, visibility, payload
  )
  VALUES (
    p_session_id,
    v_round_id,
    'secret_assigned',
    'secret_keeper',
    jsonb_build_object('round_id', v_round_id, 'room_id', v_room_id)
  );

  RETURN v_round_id;
END;
$$;

REVOKE ALL ON FUNCTION public.start_round(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_round(uuid, uuid) TO authenticated;

COMMIT;
