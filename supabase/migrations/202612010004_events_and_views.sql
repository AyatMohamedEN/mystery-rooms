-- Phase 2 Migration 0004: Game Events, Credential Helpers, and Protected Views
-- Rules version: 2 (aligned with project-docs/DATABASE_SCHEMA_0600987a.md & SECURITY_RULES_18d2b242.md)

-- 1. game_events (Append-only allow-listed notifications)
CREATE TABLE public.game_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  round_id uuid NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (
    event_type IN (
      'session_created',
      'student_added',
      'student_code_issued',
      'student_code_revoked',
      'schedule_built',
      'round_started',
      'secret_assigned',
      'question_count_changed',
      'room_eliminated',
      'room_elimination_undone',
      'final_guess_recorded',
      'secret_keeper_round_ended',
      'round_completed',
      'round_abandoned',
      'session_closed'
    )
  ),
  actor_session_student_id uuid NULL REFERENCES public.session_students(id),
  actor_teacher_id uuid NULL REFERENCES public.profiles(id),
  visibility text NOT NULL CHECK (visibility IN ('teacher', 'detective', 'secret_keeper')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_game_events_visibility_match CHECK (
    (visibility = 'secret_keeper' AND event_type IN ('secret_assigned', 'secret_keeper_round_ended'))
    OR (visibility = 'detective' AND event_type IN ('room_eliminated', 'room_elimination_undone', 'final_guess_recorded'))
    OR (visibility = 'teacher' AND event_type IN (
      'session_created',
      'student_added',
      'student_code_issued',
      'student_code_revoked',
      'schedule_built',
      'round_started',
      'question_count_changed',
      'round_completed',
      'round_abandoned',
      'session_closed'
    ))
  ),
  CONSTRAINT chk_game_events_no_code_secrets CHECK (
    NOT (payload ?| ARRAY['code', 'plaintext', 'code_hash', 'verifier'])
  )
);

CREATE INDEX idx_game_events_session_created
  ON public.game_events (session_id, created_at);

-- 2. Credential and authorization helper predicates
-- NOTE: Concrete student credential format is OPEN — Requires project owner approval.
-- These helpers derive identity exclusively from verified request.jwt.claims (never from
-- client-supplied request parameters). They fail closed (return NULL) when claims are absent.
CREATE OR REPLACE FUNCTION app_private.current_teacher_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid();
$$;

CREATE OR REPLACE FUNCTION app_private.current_session_student_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw text;
BEGIN
  v_raw := NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'session_student_id', '');
  IF v_raw IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN v_raw::uuid;
EXCEPTION
  WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.current_student_session_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_raw text;
BEGIN
  v_raw := NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'session_id', '');
  IF v_raw IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN v_raw::uuid;
EXCEPTION
  WHEN invalid_text_representation THEN
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION app_private.is_session_teacher(p_session_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.game_sessions gs
    WHERE gs.id = p_session_id
      AND gs.teacher_id = app_private.current_teacher_id()
      AND app_private.current_session_student_id() IS NULL
  );
$$;

-- Active Detective predicate: requires BOTH assignment_status = 'active' AND rounds.status IN ('active', 'paused')
CREATE OR REPLACE FUNCTION app_private.is_active_or_paused_detective()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.round_assignments ra
    JOIN public.rounds r ON r.id = ra.round_id
    JOIN public.session_students ss ON ss.id = ra.session_student_id
    WHERE ra.session_student_id = app_private.current_session_student_id()
      AND ss.session_id = app_private.current_student_session_id()
      AND r.session_id = ss.session_id
      AND ra.game_role = 'detective'
      AND ra.assignment_status = 'active'
      AND r.status IN ('active', 'paused')
  );
$$;

CREATE OR REPLACE FUNCTION app_private.is_detective_for_round(
  p_round_id uuid,
  p_require_in_progress boolean DEFAULT false
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.round_assignments ra
    JOIN public.rounds r ON r.id = ra.round_id
    JOIN public.session_students ss ON ss.id = ra.session_student_id
    WHERE r.id = p_round_id
      AND ra.session_student_id = app_private.current_session_student_id()
      AND ss.session_id = app_private.current_student_session_id()
      AND r.session_id = ss.session_id
      AND ra.game_role = 'detective'
      AND (
        NOT p_require_in_progress
        OR (ra.assignment_status = 'active' AND r.status IN ('active', 'paused'))
      )
  );
$$;

CREATE OR REPLACE FUNCTION app_private.is_secret_keeper_for_round(
  p_round_id uuid,
  p_require_in_progress boolean DEFAULT false
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.round_assignments ra
    JOIN public.rounds r ON r.id = ra.round_id
    JOIN public.session_students ss ON ss.id = ra.session_student_id
    WHERE r.id = p_round_id
      AND ra.session_student_id = app_private.current_session_student_id()
      AND ss.session_id = app_private.current_student_session_id()
      AND r.session_id = ss.session_id
      AND ra.game_role = 'secret_keeper'
      AND (
        NOT p_require_in_progress
        OR (ra.assignment_status = 'active' AND r.status IN ('active', 'paused'))
      )
  );
$$;

-- 3. Views (DATABASE_SCHEMA.md section 7)

-- teacher_role_status: One row per present student per role
CREATE OR REPLACE VIEW public.teacher_role_status
WITH (security_invoker = true)
AS
SELECT
  ss.session_id,
  ss.id AS session_student_id,
  ss.display_name,
  roles.game_role,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.round_assignments ra
      JOIN public.rounds r ON r.id = ra.round_id
      WHERE ra.session_student_id = ss.id
        AND ra.game_role = roles.game_role
        AND ra.assignment_status = 'active'
        AND r.status IN ('active', 'paused')
    ) THEN 'temporarily_assigned'
    WHEN EXISTS (
      SELECT 1
      FROM public.participation_records pr
      WHERE pr.session_student_id = ss.id
        AND pr.game_role = roles.game_role
    ) THEN 'completed'
    ELSE 'not_completed'
  END AS role_status
FROM public.session_students ss
CROSS JOIN (VALUES ('detective'::text), ('secret_keeper'::text)) AS roles(game_role);

-- teacher_secret_room: Secret catalog info for rounds the teacher owns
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
JOIN public.room_catalog rc ON rc.id = s.room_id;

-- detective_room_board: All 10 catalog rows plus elimination flag while Detective is active/paused.
-- Resolves active Detective round via SECURITY DEFINER helper so Detective still cannot SELECT rounds/round_assignments.
-- CRITICAL: Never joins or references public.secrets.
CREATE OR REPLACE FUNCTION app_private.current_active_detective_round_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id
  FROM public.round_assignments ra
  JOIN public.rounds r ON r.id = ra.round_id
  JOIN public.session_students ss ON ss.id = ra.session_student_id
  WHERE ra.session_student_id = app_private.current_session_student_id()
    AND ss.session_id = app_private.current_student_session_id()
    AND r.session_id = ss.session_id
    AND ra.game_role = 'detective'
    AND ra.assignment_status = 'active'
    AND r.status IN ('active', 'paused')
  LIMIT 1;
$$;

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
WHERE app_private.current_active_detective_round_id() IS NOT NULL;

-- leaderboard: Owning teacher view of completed Detective question totals (no rank column, no Secret Keeper rows)
CREATE OR REPLACE VIEW public.leaderboard
WITH (security_invoker = true)
AS
SELECT
  ss.session_id,
  ss.id AS session_student_id,
  ss.display_name,
  SUM(r.final_question_count)::integer AS detective_score
FROM public.participation_records pr
JOIN public.session_students ss ON ss.id = pr.session_student_id
JOIN public.rounds r ON r.id = pr.round_id
WHERE pr.game_role = 'detective'
  AND r.status = 'completed'
  AND r.final_question_count IS NOT NULL
GROUP BY ss.session_id, ss.id, ss.display_name;

-- my_seat: Caller's own assignment & parent round status only.
-- Exposes NO guesses, NO secret room id, NO question_count, NO final_question_count.
CREATE OR REPLACE VIEW public.my_seat
WITH (security_barrier = true)
AS
SELECT
  ss.session_id,
  ra.round_id,
  ra.game_role,
  ra.assignment_status,
  r.status AS round_status
FROM public.round_assignments ra
JOIN public.rounds r ON r.id = ra.round_id
JOIN public.session_students ss ON ss.id = ra.session_student_id
WHERE ra.session_student_id = app_private.current_session_student_id()
  AND ss.session_id = app_private.current_student_session_id()
  AND r.session_id = ss.session_id;

-- detective_result: Caller's Detective assignment guesses & outcome once completed.
-- OMITS question_count, final_question_count, and secrets.room_id.
CREATE OR REPLACE VIEW public.detective_result
WITH (security_barrier = true)
AS
SELECT
  ra.round_id,
  r.status AS round_status,
  CASE
    WHEN r.status = 'completed' THEN r.outcome
    ELSE NULL
  END AS outcome,
  fg.attempt_number,
  fg.room_id AS selected_room_id,
  fg.is_correct
FROM public.round_assignments ra
JOIN public.rounds r ON r.id = ra.round_id
JOIN public.session_students ss ON ss.id = ra.session_student_id
LEFT JOIN public.final_guesses fg
  ON fg.round_id = r.id
 AND fg.session_student_id = ra.session_student_id
WHERE ra.game_role = 'detective'
  AND ra.session_student_id = app_private.current_session_student_id()
  AND ss.session_id = app_private.current_student_session_id()
  AND r.session_id = ss.session_id;

-- secret_keeper_room: Trusted SECURITY DEFINER path returning ONLY the single assigned room
-- while assignment_status = 'active' AND rounds.status IN ('active', 'paused').
CREATE OR REPLACE FUNCTION public.secret_keeper_room()
RETURNS TABLE (
  round_id uuid,
  room_id uuid,
  sort_order integer,
  label text,
  image_key text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    r.id AS round_id,
    rc.id AS room_id,
    rc.sort_order,
    rc.label,
    rc.image_key
  FROM public.round_assignments ra
  JOIN public.rounds r ON r.id = ra.round_id
  JOIN public.session_students ss ON ss.id = ra.session_student_id
  JOIN public.secrets s ON s.round_id = r.id
  JOIN public.room_catalog rc ON rc.id = s.room_id
  WHERE ra.session_student_id = app_private.current_session_student_id()
    AND ss.session_id = app_private.current_student_session_id()
    AND r.session_id = ss.session_id
    AND ra.game_role = 'secret_keeper'
    AND ra.assignment_status = 'active'
    AND r.status IN ('active', 'paused');
$$;
