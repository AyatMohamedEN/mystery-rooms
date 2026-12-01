-- Phase 3 Forward Migration 0007: Teacher Username Identity, Shared Session Access Codes,
-- Join Requests, Renewable Student Sessions, Rate Limits, and Updated Event Allow-List
-- Rules version: 2 (aligned with project-docs/DATABASE_SCHEMA_0600987a.md & SECURITY_RULES_18d2b242.md)
--
-- Note: Preserves Phase 2 migrations 0001-0006 untouched and transitions forward cleanly.

-- 1. Extend public.profiles with normalized unique teacher username (Username + Password auth)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username text;

UPDATE public.profiles
SET username = 'teacher_' || left(replace(id::text, '-', ''), 12)
WHERE username IS NULL OR btrim(username) = '';

ALTER TABLE public.profiles
  ALTER COLUMN username SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND conname = 'chk_profiles_username_format'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_username_format
      CHECK (username ~ '^[a-z0-9._-]{3,32}$');
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_profiles_username_lower
  ON public.profiles (lower(username));

-- Auto-provision teacher profiles on auth.users creation ONLY for non-ephemeral teacher accounts.
-- Ephemeral student sessions (account_kind = 'ephemeral_student' or is_anonymous = true) are skipped.
CREATE OR REPLACE FUNCTION app_private.handle_new_teacher_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account_kind text;
  v_raw_username text;
  v_username text;
  v_display_name text;
BEGIN
  v_account_kind := COALESCE(NEW.raw_app_meta_data ->> 'account_kind', '');
  IF v_account_kind = 'ephemeral_student' OR COALESCE(NEW.is_anonymous, false) THEN
    RETURN NEW;
  END IF;

  IF NEW.email IS NULL THEN
    RETURN NEW;
  END IF;

  v_raw_username := COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'username'), ''),
    split_part(lower(NEW.email), '@', 1)
  );
  v_username := regexp_replace(lower(v_raw_username), '[^a-z0-9._-]', '', 'g');

  IF length(v_username) < 3 OR length(v_username) > 32 THEN
    v_username := 'teacher_' || left(replace(NEW.id::text, '-', ''), 12);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE lower(p.username) = lower(v_username)
      AND p.id <> NEW.id
  ) THEN
    v_username := left(v_username, 19) || '_' || left(replace(NEW.id::text, '-', ''), 12);
  END IF;

  v_display_name := COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'display_name'), ''),
    v_username
  );

  INSERT INTO public.profiles (id, username, display_name)
  VALUES (NEW.id, v_username, v_display_name)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_teacher_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_teacher_profile
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION app_private.handle_new_teacher_user();

-- 2. Retire Phase 2 per-student code table and stubs
DROP FUNCTION IF EXISTS public.issue_student_access_code(uuid);
DROP FUNCTION IF EXISTS public.revoke_student_access_code(uuid);
DROP FUNCTION IF EXISTS public.join_with_student_code(text);

DROP TRIGGER IF EXISTS trg_student_access_codes_same_session ON public.student_access_codes;
DROP FUNCTION IF EXISTS app_private.enforce_access_code_same_session();
DROP TABLE IF EXISTS public.student_access_codes;

-- 3. session_access_codes (One active 8-char, 12-hour shared verifier per classroom session)
CREATE TABLE public.session_access_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '12 hours'),
  revoked_at timestamptz NULL,
  created_by_teacher_id uuid NOT NULL REFERENCES public.profiles(id),
  CONSTRAINT chk_session_access_codes_expiry CHECK (
    expires_at > created_at AND expires_at <= created_at + interval '12 hours'
  )
);

CREATE UNIQUE INDEX uq_session_access_codes_active_per_session
  ON public.session_access_codes (session_id)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_session_access_codes_session
  ON public.session_access_codes (session_id);

CREATE OR REPLACE FUNCTION app_private.enforce_session_access_code_owner()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_teacher_id uuid;
BEGIN
  SELECT gs.teacher_id
  INTO v_teacher_id
  FROM public.game_sessions gs
  WHERE gs.id = NEW.session_id;

  IF v_teacher_id IS NULL OR v_teacher_id <> NEW.created_by_teacher_id THEN
    RAISE EXCEPTION 'Access code issuer must own the classroom session';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_session_access_codes_owner
  BEFORE INSERT OR UPDATE OF session_id, created_by_teacher_id
  ON public.session_access_codes
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_session_access_code_owner();

-- 4. session_join_requests (Pending and decided join/rejoin requests)
CREATE TABLE public.session_join_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  session_student_id uuid NOT NULL REFERENCES public.session_students(id) ON DELETE CASCADE,
  access_code_id uuid NOT NULL REFERENCES public.session_access_codes(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'approved', 'rejected', 'cancelled', 'expired')
  ),
  claim_secret_hash text NOT NULL,
  claimed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz NULL,
  decided_by_teacher_id uuid NULL REFERENCES public.profiles(id),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes')
);

CREATE INDEX idx_session_join_requests_session_status
  ON public.session_join_requests (session_id, status, created_at DESC);

CREATE INDEX idx_session_join_requests_student
  ON public.session_join_requests (session_student_id, created_at DESC);

CREATE OR REPLACE FUNCTION app_private.enforce_join_request_same_session()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_student_session_id uuid;
  v_code_session_id uuid;
BEGIN
  SELECT ss.session_id
  INTO v_student_session_id
  FROM public.session_students ss
  WHERE ss.id = NEW.session_student_id;

  SELECT sac.session_id
  INTO v_code_session_id
  FROM public.session_access_codes sac
  WHERE sac.id = NEW.access_code_id;

  IF v_student_session_id IS NULL OR v_student_session_id <> NEW.session_id THEN
    RAISE EXCEPTION 'Join request student must belong to the target session';
  END IF;

  IF v_code_session_id IS NULL OR v_code_session_id <> NEW.session_id THEN
    RAISE EXCEPTION 'Join request access code must belong to the target session';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_session_join_requests_same_session
  BEFORE INSERT OR UPDATE OF session_id, session_student_id, access_code_id
  ON public.session_join_requests
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_join_request_same_session();

-- 5. student_sessions (Single active approved connection per student; 30-min renewable lease)
CREATE TABLE public.student_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  session_student_id uuid NOT NULL REFERENCES public.session_students(id) ON DELETE CASCADE,
  join_request_id uuid NOT NULL UNIQUE REFERENCES public.session_join_requests(id) ON DELETE CASCADE,
  auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz NULL
);

CREATE UNIQUE INDEX uq_student_sessions_active_per_student
  ON public.student_sessions (session_student_id)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_student_sessions_session_active
  ON public.student_sessions (session_id)
  WHERE revoked_at IS NULL;

CREATE OR REPLACE FUNCTION app_private.enforce_student_session_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_req record;
BEGIN
  SELECT sjr.session_id, sjr.session_student_id, sjr.status
  INTO v_req
  FROM public.session_join_requests sjr
  WHERE sjr.id = NEW.join_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Referenced join request does not exist';
  END IF;

  IF v_req.session_id <> NEW.session_id OR v_req.session_student_id <> NEW.session_student_id THEN
    RAISE EXCEPTION 'Student session must match approved join request session and student';
  END IF;

  IF TG_OP = 'INSERT' AND v_req.status <> 'approved' THEN
    RAISE EXCEPTION 'Student session requires an approved join request';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_student_sessions_integrity
  BEFORE INSERT OR UPDATE OF join_request_id, session_id, session_student_id
  ON public.student_sessions
  FOR EACH ROW
  EXECUTE FUNCTION app_private.enforce_student_session_integrity();

-- 6. Private rate-limit state table (never directly accessible to clients)
CREATE TABLE app_private.join_rate_limits (
  bucket_key text PRIMARY KEY,
  attempt_count integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  blocked_until timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Update game_events constraints for Phase 3 shared-code & approval events
DO $$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.game_events'::regclass
      AND c.contype = 'c'
      AND (
        c.conname LIKE '%event_type%'
        OR c.conname IN ('chk_game_events_visibility_match', 'chk_game_events_no_code_secrets')
      )
  LOOP
    EXECUTE format('ALTER TABLE public.game_events DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END;
$$;

ALTER TABLE public.game_events
  ADD CONSTRAINT chk_game_events_event_type CHECK (
    event_type IN (
      'session_created',
      'student_added',
      'session_code_issued',
      'session_code_revoked',
      'join_requested',
      'join_approved',
      'join_rejected',
      'student_session_revoked',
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
  ADD CONSTRAINT chk_game_events_visibility_match CHECK (
    (visibility = 'secret_keeper' AND event_type IN ('secret_assigned', 'secret_keeper_round_ended'))
    OR (visibility = 'detective' AND event_type IN ('room_eliminated', 'room_elimination_undone', 'final_guess_recorded'))
    OR (visibility = 'teacher' AND event_type IN (
      'session_created',
      'student_added',
      'session_code_issued',
      'session_code_revoked',
      'join_requested',
      'join_approved',
      'join_rejected',
      'student_session_revoked',
      'schedule_built',
      'round_started',
      'question_count_changed',
      'round_completed',
      'round_abandoned',
      'session_closed'
    ))
  ),
  ADD CONSTRAINT chk_game_events_no_code_secrets CHECK (
    NOT (
      payload ?| ARRAY[
        'code',
        'plaintext',
        'code_hash',
        'verifier',
        'claim_secret',
        'claim_secret_hash'
      ]
    )
  );
