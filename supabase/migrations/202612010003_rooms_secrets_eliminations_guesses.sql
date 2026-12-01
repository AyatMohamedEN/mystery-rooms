-- Phase 2 Migration 0003: Room Catalog, Secrets, Eliminations, and Final Guesses
-- Rules version: 2 (aligned with project-docs/DATABASE_SCHEMA_0600987a.md)
--
-- Deliberately excluded:
--   - No prompts, prompt_attempts, accepted_answers, or furniture Boolean columns
--   - No seeding of the 10 room_catalog rows (image files are OPEN)

-- 1. room_catalog (Fixed 10-room list; no secret flag)
CREATE TABLE public.room_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sort_order integer NOT NULL UNIQUE CHECK (sort_order BETWEEN 1 AND 10),
  image_key text NOT NULL,
  label text NOT NULL
);

-- 2. secrets (One secret room per round attempt)
CREATE TABLE public.secrets (
  round_id uuid PRIMARY KEY REFERENCES public.rounds(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES public.room_catalog(id),
  assigned_at timestamptz NOT NULL DEFAULT now(),
  assignment_source text NOT NULL CHECK (assignment_source = 'random')
);

-- 3. eliminations (Detective working X marks)
CREATE TABLE public.eliminations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  room_id uuid NOT NULL REFERENCES public.room_catalog(id),
  session_student_id uuid NOT NULL REFERENCES public.session_students(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  undone_at timestamptz NULL
);

CREATE UNIQUE INDEX uq_eliminations_active_room
  ON public.eliminations (round_id, room_id)
  WHERE undone_at IS NULL;

CREATE INDEX idx_eliminations_round
  ON public.eliminations (round_id);

CREATE OR REPLACE FUNCTION app_private.enforce_elimination_detective()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.round_assignments ra
    WHERE ra.round_id = NEW.round_id
      AND ra.session_student_id = NEW.session_student_id
      AND ra.game_role = 'detective'
  ) THEN
    RAISE EXCEPTION 'Eliminations belong only to the round Detective';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_eliminations_detective_check
  BEFORE INSERT OR UPDATE OF round_id, session_student_id
  ON public.eliminations
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_elimination_detective();

-- 4. final_guesses (Up to two sequential guesses per round)
CREATE TABLE public.final_guesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  round_id uuid NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
  session_student_id uuid NOT NULL REFERENCES public.session_students(id),
  room_id uuid NOT NULL REFERENCES public.room_catalog(id),
  attempt_number integer NOT NULL CHECK (attempt_number IN (1, 2)),
  is_correct boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_final_guesses_attempt UNIQUE (round_id, attempt_number)
);

CREATE OR REPLACE FUNCTION app_private.enforce_final_guess_sequence()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_first_correct boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.round_assignments ra
    WHERE ra.round_id = NEW.round_id
      AND ra.session_student_id = NEW.session_student_id
      AND ra.game_role = 'detective'
  ) THEN
    RAISE EXCEPTION 'Final guesses belong only to the round Detective';
  END IF;

  IF NEW.attempt_number = 2 THEN
    SELECT fg.is_correct
    INTO v_first_correct
    FROM public.final_guesses fg
    WHERE fg.round_id = NEW.round_id
      AND fg.attempt_number = 1;

    IF v_first_correct IS NULL THEN
      RAISE EXCEPTION 'Attempt 2 requires an existing attempt 1';
    END IF;

    IF v_first_correct IS TRUE THEN
      RAISE EXCEPTION 'Attempt 2 is not allowed after a correct attempt 1';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_final_guesses_sequential_and_detective
  BEFORE INSERT ON public.final_guesses
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_final_guess_sequence();
