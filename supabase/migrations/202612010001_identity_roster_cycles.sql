-- Phase 2 Migration 0001: Identity, Roster, Access Codes, and Rotation Cycles
-- Rules version: 2 (aligned with project-docs/DATABASE_SCHEMA_0600987a.md)
--
-- Scope:
--   - app_private helper schema
--   - profiles
--   - game_sessions
--   - session_students
--   - student_access_codes
--   - rotation_cycles
--
-- Deliberately excluded:
--   - No session-wide access-code column on game_sessions
--   - No saved class-roster table (OPEN)
--   - No plaintext access-code column

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC, anon, authenticated;

-- 1. profiles (Teacher identity only; students do not get permanent accounts)
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (length(btrim(display_name)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. game_sessions
CREATE TABLE public.game_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES public.profiles(id),
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  status text NOT NULL DEFAULT 'roster' CHECK (
    status IN (
      'roster',
      'scheduled',
      'in_round',
      'paused',
      'between_rounds',
      'cycle_complete',
      'completed',
      'cancelled'
    )
  ),
  rules_version integer NOT NULL DEFAULT 2 CHECK (rules_version = 2),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz NULL,
  ended_at timestamptz NULL
);

CREATE INDEX idx_game_sessions_teacher_created
  ON public.game_sessions (teacher_id, created_at DESC);

-- 3. session_students (Duplicate display names allowed; UUID id is identity)
CREATE TABLE public.session_students (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (length(btrim(display_name)) > 0),
  added_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_session_students_session_and_id UNIQUE (session_id, id)
);

CREATE INDEX idx_session_students_session
  ON public.session_students (session_id);

-- 4. rotation_cycles (One cycle per session)
CREATE TABLE public.rotation_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL UNIQUE REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  cycle_number integer NOT NULL DEFAULT 1 CHECK (cycle_number = 1),
  opened_at timestamptz NOT NULL DEFAULT now(),
  roster_locked_at timestamptz NULL,
  CONSTRAINT uq_rotation_cycles_session_cycle UNIQUE (session_id, cycle_number)
);

-- Reject roster modifications once the schedule/roster is locked
CREATE OR REPLACE FUNCTION app_private.enforce_roster_unlocked()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_session_id uuid;
  v_status text;
  v_locked_at timestamptz;
BEGIN
  v_session_id := COALESCE(NEW.session_id, OLD.session_id);

  SELECT gs.status, rc.roster_locked_at
  INTO v_status, v_locked_at
  FROM public.game_sessions gs
  LEFT JOIN public.rotation_cycles rc ON rc.session_id = gs.id
  WHERE gs.id = v_session_id;

  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Session not found';
  END IF;

  IF v_status <> 'roster' OR v_locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Roster is locked and cannot be modified';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

CREATE TRIGGER trg_session_students_roster_unlocked
  BEFORE INSERT OR UPDATE OR DELETE ON public.session_students
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_roster_unlocked();

-- 5. student_access_codes (Verifier only; never stores plaintext)
CREATE TABLE public.student_access_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_student_id uuid NOT NULL REFERENCES public.session_students(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz NULL,
  created_by_teacher_id uuid NOT NULL REFERENCES public.profiles(id)
);

CREATE UNIQUE INDEX uq_student_access_codes_active_per_student
  ON public.student_access_codes (session_student_id)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_student_access_codes_student
  ON public.student_access_codes (session_student_id);

-- Enforce that the student row and created_by_teacher_id belong to the same session
CREATE OR REPLACE FUNCTION app_private.enforce_access_code_same_session()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
BEGIN
  SELECT gs.teacher_id
  INTO v_teacher_id
  FROM public.session_students ss
  JOIN public.game_sessions gs ON gs.id = ss.session_id
  WHERE ss.id = NEW.session_student_id;

  IF v_teacher_id IS NULL OR v_teacher_id <> NEW.created_by_teacher_id THEN
    RAISE EXCEPTION 'Access code issuer must own the student session';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_student_access_codes_same_session
  BEFORE INSERT OR UPDATE OF session_student_id, created_by_teacher_id
  ON public.student_access_codes
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_access_code_same_session();
