-- Phase 2 Migration 0002: Schedule Pairings, Rounds, Round Assignments, and Participation
-- Rules version: 2 (aligned with project-docs/DATABASE_SCHEMA_0600987a.md)
--
-- Deliberately excluded:
--   - No 'unassigned' role
--   - No score_entries table
--   - Participation key includes game_role so Detective and Secret Keeper are independent

-- 1. cycle_pairings
CREATE TABLE public.cycle_pairings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES public.rotation_cycles(id) ON DELETE CASCADE,
  round_number integer NOT NULL CHECK (round_number >= 1),
  detective_student_id uuid NOT NULL REFERENCES public.session_students(id),
  secret_keeper_student_id uuid NOT NULL REFERENCES public.session_students(id),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'satisfied')),
  CONSTRAINT uq_cycle_pairings_round UNIQUE (cycle_id, round_number),
  CONSTRAINT uq_cycle_pairings_detective UNIQUE (cycle_id, detective_student_id),
  CONSTRAINT uq_cycle_pairings_secret_keeper UNIQUE (cycle_id, secret_keeper_student_id),
  CONSTRAINT chk_cycle_pairings_distinct_students CHECK (detective_student_id <> secret_keeper_student_id)
);

CREATE OR REPLACE FUNCTION app_private.enforce_pairing_same_session()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_cycle_session_id uuid;
  v_det_session_id uuid;
  v_sk_session_id uuid;
BEGIN
  SELECT session_id INTO v_cycle_session_id
  FROM public.rotation_cycles
  WHERE id = NEW.cycle_id;

  SELECT session_id INTO v_det_session_id
  FROM public.session_students
  WHERE id = NEW.detective_student_id;

  SELECT session_id INTO v_sk_session_id
  FROM public.session_students
  WHERE id = NEW.secret_keeper_student_id;

  IF v_cycle_session_id IS NULL
     OR v_det_session_id IS DISTINCT FROM v_cycle_session_id
     OR v_sk_session_id IS DISTINCT FROM v_cycle_session_id THEN
    RAISE EXCEPTION 'Pairing students must belong to the cycle session';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_cycle_pairings_same_session
  BEFORE INSERT OR UPDATE OF cycle_id, detective_student_id, secret_keeper_student_id
  ON public.cycle_pairings
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_pairing_same_session();

-- 2. rounds
CREATE TABLE public.rounds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  cycle_id uuid NOT NULL REFERENCES public.rotation_cycles(id) ON DELETE CASCADE,
  pairing_id uuid NOT NULL REFERENCES public.cycle_pairings(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('active', 'paused', 'completed', 'abandoned')),
  question_count integer NOT NULL DEFAULT 0 CHECK (question_count >= 0),
  final_question_count integer NULL CHECK (final_question_count IS NULL OR final_question_count >= 0),
  outcome text NULL CHECK (outcome IS NULL OR outcome IN ('detective_won', 'detective_lost')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz NULL,
  CONSTRAINT chk_rounds_completed_fields CHECK (
    status <> 'completed' OR (final_question_count IS NOT NULL AND outcome IS NOT NULL AND ended_at IS NOT NULL)
  ),
  CONSTRAINT chk_rounds_abandoned_fields CHECK (
    status <> 'abandoned' OR (final_question_count IS NULL AND outcome IS NULL AND ended_at IS NOT NULL)
  ),
  CONSTRAINT chk_rounds_in_progress_fields CHECK (
    status IN ('completed', 'abandoned') OR (final_question_count IS NULL AND outcome IS NULL AND ended_at IS NULL)
  )
);

CREATE UNIQUE INDEX uq_rounds_one_in_progress_per_pairing
  ON public.rounds (pairing_id)
  WHERE status IN ('active', 'paused');

CREATE INDEX idx_rounds_session_status
  ON public.rounds (session_id, status);

CREATE OR REPLACE FUNCTION app_private.enforce_round_consistency()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_pairing_cycle_id uuid;
  v_cycle_session_id uuid;
BEGIN
  SELECT cp.cycle_id, rc.session_id
  INTO v_pairing_cycle_id, v_cycle_session_id
  FROM public.cycle_pairings cp
  JOIN public.rotation_cycles rc ON rc.id = cp.cycle_id
  WHERE cp.id = NEW.pairing_id;

  IF v_pairing_cycle_id IS NULL
     OR NEW.cycle_id IS DISTINCT FROM v_pairing_cycle_id
     OR NEW.session_id IS DISTINCT FROM v_cycle_session_id THEN
    RAISE EXCEPTION 'Round session, cycle, and pairing must match';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_rounds_consistency
  BEFORE INSERT OR UPDATE OF session_id, cycle_id, pairing_id
  ON public.rounds
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_round_consistency();

CREATE OR REPLACE FUNCTION app_private.enforce_round_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.status IN ('completed', 'abandoned') THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.question_count IS DISTINCT FROM OLD.question_count
       OR NEW.final_question_count IS DISTINCT FROM OLD.final_question_count
       OR NEW.outcome IS DISTINCT FROM OLD.outcome
       OR NEW.started_at IS DISTINCT FROM OLD.started_at
       OR NEW.ended_at IS DISTINCT FROM OLD.ended_at THEN
      RAISE EXCEPTION 'Completed or abandoned round fields are immutable';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_rounds_immutable_after_end
  BEFORE UPDATE ON public.rounds
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_round_immutability();

-- 3. round_assignments (Temporary seats for one round attempt)
CREATE TABLE public.round_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  session_student_id uuid NOT NULL REFERENCES public.session_students(id),
  game_role text NOT NULL CHECK (game_role IN ('detective', 'secret_keeper')),
  assignment_status text NOT NULL CHECK (assignment_status IN ('active', 'completed', 'released')),
  drawn_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz NULL,
  CONSTRAINT uq_round_assignments_role UNIQUE (round_id, game_role),
  CONSTRAINT uq_round_assignments_student UNIQUE (round_id, session_student_id),
  CONSTRAINT chk_round_assignments_released_at CHECK (
    (assignment_status = 'released' AND released_at IS NOT NULL)
    OR (assignment_status <> 'released' AND released_at IS NULL)
  )
);

CREATE INDEX idx_round_assignments_student
  ON public.round_assignments (session_student_id, assignment_status);

CREATE OR REPLACE FUNCTION app_private.enforce_assignment_matches_pairing()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_detective_id uuid;
  v_secret_keeper_id uuid;
BEGIN
  SELECT cp.detective_student_id, cp.secret_keeper_student_id
  INTO v_detective_id, v_secret_keeper_id
  FROM public.rounds r
  JOIN public.cycle_pairings cp ON cp.id = r.pairing_id
  WHERE r.id = NEW.round_id;

  IF v_detective_id IS NULL THEN
    RAISE EXCEPTION 'Parent round or pairing not found';
  END IF;

  IF NEW.game_role = 'detective' AND NEW.session_student_id IS DISTINCT FROM v_detective_id THEN
    RAISE EXCEPTION 'Detective assignment does not match pairing';
  END IF;

  IF NEW.game_role = 'secret_keeper' AND NEW.session_student_id IS DISTINCT FROM v_secret_keeper_id THEN
    RAISE EXCEPTION 'Secret Keeper assignment does not match pairing';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_round_assignments_match_pairing
  BEFORE INSERT OR UPDATE OF round_id, session_student_id, game_role
  ON public.round_assignments
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_assignment_matches_pairing();

-- 4. participation_records (Completed role history only)
CREATE TABLE public.participation_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES public.rotation_cycles(id) ON DELETE CASCADE,
  round_id uuid NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  session_student_id uuid NOT NULL REFERENCES public.session_students(id),
  game_role text NOT NULL CHECK (game_role IN ('detective', 'secret_keeper')),
  participated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_participation_cycle_student_role UNIQUE (cycle_id, session_student_id, game_role),
  CONSTRAINT uq_participation_round_role UNIQUE (round_id, game_role)
);

CREATE OR REPLACE FUNCTION app_private.enforce_participation_completed_round()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_round_status text;
  v_round_cycle_id uuid;
  v_assignment_status text;
BEGIN
  SELECT r.status, r.cycle_id, ra.assignment_status
  INTO v_round_status, v_round_cycle_id, v_assignment_status
  FROM public.rounds r
  JOIN public.round_assignments ra
    ON ra.round_id = r.id
   AND ra.session_student_id = NEW.session_student_id
   AND ra.game_role = NEW.game_role
  WHERE r.id = NEW.round_id;

  IF v_round_status IS DISTINCT FROM 'completed'
     OR v_round_cycle_id IS DISTINCT FROM NEW.cycle_id
     OR v_assignment_status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'Participation records may only be created for completed round assignments';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_participation_only_completed_round
  BEFORE INSERT ON public.participation_records
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_participation_completed_round();
