-- Phase 2 Migration 0005: Row Level Security, Minimum Grants, and Function Stubs
-- Rules version: 2 (aligned with project-docs/DATABASE_SCHEMA_0600987a.md & SECURITY_RULES_18d2b242.md)

-- 1. Enable and FORCE Row Level Security on every table
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.game_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_sessions FORCE ROW LEVEL SECURITY;

ALTER TABLE public.session_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.session_students FORCE ROW LEVEL SECURITY;

ALTER TABLE public.student_access_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_access_codes FORCE ROW LEVEL SECURITY;

ALTER TABLE public.rotation_cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rotation_cycles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.cycle_pairings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cycle_pairings FORCE ROW LEVEL SECURITY;

ALTER TABLE public.rounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rounds FORCE ROW LEVEL SECURITY;

ALTER TABLE public.round_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.round_assignments FORCE ROW LEVEL SECURITY;

ALTER TABLE public.participation_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participation_records FORCE ROW LEVEL SECURITY;

ALTER TABLE public.room_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.room_catalog FORCE ROW LEVEL SECURITY;

ALTER TABLE public.secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.secrets FORCE ROW LEVEL SECURITY;

ALTER TABLE public.eliminations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eliminations FORCE ROW LEVEL SECURITY;

ALTER TABLE public.final_guesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.final_guesses FORCE ROW LEVEL SECURITY;

ALTER TABLE public.game_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_events FORCE ROW LEVEL SECURITY;

-- 2. Revoke all default table/view/function privileges, then grant minimum SELECTs
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- No SELECT on student_access_codes for any client role.
-- Teacher reads base tables via RLS; students have no direct SELECT on secrets, rounds,
-- round_assignments, cycle_pairings, participation_records, or student_access_codes.
GRANT SELECT ON
  public.profiles,
  public.game_sessions,
  public.session_students,
  public.rotation_cycles,
  public.cycle_pairings,
  public.rounds,
  public.round_assignments,
  public.participation_records,
  public.room_catalog,
  public.secrets,
  public.eliminations,
  public.final_guesses,
  public.game_events
TO authenticated;

GRANT SELECT ON
  public.teacher_role_status,
  public.teacher_secret_room,
  public.leaderboard,
  public.detective_room_board,
  public.my_seat,
  public.detective_result
TO authenticated;

GRANT EXECUTE ON FUNCTION public.secret_keeper_room() TO authenticated;

-- 3. Row Level Security Policies

-- profiles: teacher sees own profile only
CREATE POLICY profiles_teacher_select
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    id = app_private.current_teacher_id()
    AND app_private.current_session_student_id() IS NULL
  );

-- game_sessions: owning teacher only
CREATE POLICY game_sessions_teacher_select
  ON public.game_sessions
  FOR SELECT
  TO authenticated
  USING (app_private.is_session_teacher(id));

-- session_students: owning teacher only
CREATE POLICY session_students_teacher_select
  ON public.session_students
  FOR SELECT
  TO authenticated
  USING (app_private.is_session_teacher(session_id));

-- student_access_codes: deny all client reads
CREATE POLICY student_access_codes_deny_all
  ON public.student_access_codes
  FOR SELECT
  TO authenticated
  USING (false);

-- rotation_cycles: owning teacher only
CREATE POLICY rotation_cycles_teacher_select
  ON public.rotation_cycles
  FOR SELECT
  TO authenticated
  USING (app_private.is_session_teacher(session_id));

-- cycle_pairings: owning teacher only
CREATE POLICY cycle_pairings_teacher_select
  ON public.cycle_pairings
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.rotation_cycles rc
      WHERE rc.id = cycle_pairings.cycle_id
        AND app_private.is_session_teacher(rc.session_id)
    )
  );

-- rounds: owning teacher only (students use my_seat / detective_result so question counts are never exposed)
CREATE POLICY rounds_teacher_select
  ON public.rounds
  FOR SELECT
  TO authenticated
  USING (app_private.is_session_teacher(session_id));

-- round_assignments: owning teacher only (students read own row via my_seat)
CREATE POLICY round_assignments_teacher_select
  ON public.round_assignments
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.rounds r
      WHERE r.id = round_assignments.round_id
        AND app_private.is_session_teacher(r.session_id)
    )
  );

-- participation_records: owning teacher only
CREATE POLICY participation_records_teacher_select
  ON public.participation_records
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.rotation_cycles rc
      WHERE rc.id = participation_records.cycle_id
        AND app_private.is_session_teacher(rc.session_id)
    )
  );

-- room_catalog: owning teacher OR active/paused Detective ONLY (Secret Keeper has no direct SELECT)
CREATE POLICY room_catalog_teacher_or_active_detective_select
  ON public.room_catalog
  FOR SELECT
  TO authenticated
  USING (
    (
      app_private.current_session_student_id() IS NULL
      AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = app_private.current_teacher_id()
      )
    )
    OR app_private.is_active_or_paused_detective()
  );

-- secrets: owning teacher only (no student SELECT, including Secret Keeper)
CREATE POLICY secrets_teacher_select
  ON public.secrets
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.rounds r
      WHERE r.id = secrets.round_id
        AND app_private.is_session_teacher(r.session_id)
    )
  );

-- eliminations: owning teacher OR assigned Detective for that round
CREATE POLICY eliminations_teacher_or_detective_select
  ON public.eliminations
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.rounds r
      WHERE r.id = eliminations.round_id
        AND app_private.is_session_teacher(r.session_id)
    )
    OR app_private.is_detective_for_round(round_id, false)
  );

-- final_guesses: owning teacher OR assigned Detective for that round
CREATE POLICY final_guesses_teacher_or_detective_select
  ON public.final_guesses
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.rounds r
      WHERE r.id = final_guesses.round_id
        AND app_private.is_session_teacher(r.session_id)
    )
    OR app_private.is_detective_for_round(round_id, false)
  );

-- game_events: teacher sees all visibilities in owned session;
-- Detective sees visibility='detective' for their round;
-- Secret Keeper sees visibility='secret_keeper' for their round.
CREATE POLICY game_events_role_scoped_select
  ON public.game_events
  FOR SELECT
  TO authenticated
  USING (
    app_private.is_session_teacher(session_id)
    OR (
      visibility = 'detective'
      AND round_id IS NOT NULL
      AND app_private.is_detective_for_round(round_id, false)
    )
    OR (
      visibility = 'secret_keeper'
      AND round_id IS NOT NULL
      AND app_private.is_secret_keeper_for_round(round_id, false)
    )
  );

-- 4. Trusted Backend Function Stubs (DATABASE_SCHEMA.md section 10)
-- Implemented in Phases 3-10. Stubs establish exact signatures and security attributes.

CREATE OR REPLACE FUNCTION public.create_session(p_title text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'create_session is a Phase 2 stub (implemented in Phase 4)';
END;
$$;

CREATE OR REPLACE FUNCTION public.add_session_student(p_session_id uuid, p_display_name text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'add_session_student is a Phase 2 stub (implemented in Phase 4)';
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_student_access_code(p_session_student_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'issue_student_access_code is a Phase 2 stub (implemented in Phase 3)';
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_student_access_code(p_session_student_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'revoke_student_access_code is a Phase 2 stub (implemented in Phase 3)';
END;
$$;

CREATE OR REPLACE FUNCTION public.join_with_student_code(p_access_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'join_with_student_code is a Phase 2 stub (implemented in Phase 3)';
END;
$$;

CREATE OR REPLACE FUNCTION public.lock_roster_and_build_schedule(p_session_id uuid)
RETURNS SETOF public.cycle_pairings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'lock_roster_and_build_schedule is a Phase 2 stub (implemented in Phase 5)';
END;
$$;

CREATE OR REPLACE FUNCTION public.start_round(p_session_id uuid, p_request_id uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'start_round is a Phase 2 stub (implemented in Phase 6)';
END;
$$;

CREATE OR REPLACE FUNCTION public.pause_round(p_round_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'pause_round is a Phase 2 stub (implemented in Phase 7)';
END;
$$;

CREATE OR REPLACE FUNCTION public.resume_round(p_round_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'resume_round is a Phase 2 stub (implemented in Phase 7)';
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
BEGIN
  RAISE EXCEPTION 'set_question_count is a Phase 2 stub (implemented in Phase 7)';
END;
$$;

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
BEGIN
  RAISE EXCEPTION 'eliminate_room is a Phase 2 stub (implemented in Phase 8)';
END;
$$;

CREATE OR REPLACE FUNCTION public.undo_elimination(p_round_id uuid, p_room_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'undo_elimination is a Phase 2 stub (implemented in Phase 8)';
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_final_guess(p_round_id uuid, p_room_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'submit_final_guess is a Phase 2 stub (implemented in Phases 8 and 10)';
END;
$$;

CREATE OR REPLACE FUNCTION public.abandon_round(p_round_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'abandon_round is a Phase 2 stub (implemented in Phases 7 and 10)';
END;
$$;

CREATE OR REPLACE FUNCTION public.close_session(p_session_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'close_session is a Phase 2 stub (implemented in Phase 7)';
END;
$$;

-- Unauthenticated callers may only invoke join_with_student_code once implemented
GRANT EXECUTE ON FUNCTION public.join_with_student_code(text) TO anon, authenticated;

-- Authenticated stubs (role checks are enforced inside each function implementation)
GRANT EXECUTE ON FUNCTION
  public.create_session(text),
  public.add_session_student(uuid, text),
  public.issue_student_access_code(uuid),
  public.revoke_student_access_code(uuid),
  public.lock_roster_and_build_schedule(uuid),
  public.start_round(uuid, uuid),
  public.pause_round(uuid),
  public.resume_round(uuid),
  public.set_question_count(uuid, integer, integer),
  public.eliminate_room(uuid, uuid, uuid),
  public.undo_elimination(uuid, uuid),
  public.submit_final_guess(uuid, uuid),
  public.abandon_round(uuid),
  public.close_session(uuid)
TO authenticated;
