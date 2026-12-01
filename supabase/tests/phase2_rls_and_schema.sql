-- LEGACY / HISTORICAL TEST: targets the pre-Phase-3 schema and is not runnable on the current project.
-- Superseded by phase3_auth_and_join.sql and phase12_security_acceptance.sql.
-- Retained for historical reference only; do not run against the migrated Phase-3+ schema.
-- Designed to execute inside a rolled-back transaction against a migrated Supabase/Postgres DB
-- as a privileged database role (e.g., Supabase SQL Editor / postgres) that can switch to
-- anon and authenticated and seed temporary test rows in auth.users.
--
-- Covers IMPLEMENTATION_PLAN.md Phase 2 Acceptance:
--   1. No unapproved tables or columns (prompts, prompt_attempts, accepted_answers, score_entries,
--      game_sessions access-code column, or room_catalog furniture Boolean columns).
--   2. Every public table has ENABLE + FORCE ROW LEVEL SECURITY.
--   3. Views detective_room_board, my_seat, and detective_result never expose secrets or question counts.
--   4. Realtime publication (if present) excludes student_access_codes and secrets.
--   5. Policy matrix tested across all 14 tables, all 6 views, and secret_keeper_room() for:
--        - Anonymous (anon)
--        - Current Secret Keeper (active, paused, completed, abandoned)
--        - Current Detective (active, paused, completed, abandoned)
--        - Joined Student with no current seat
--        - Other Teacher (Teacher B cross-session isolation)
--        - Owning Teacher (Teacher A)
--   6. Browser roles (anon, authenticated) cannot INSERT/UPDATE/DELETE any public table.

BEGIN;

-- 1. Confirm banned tables/columns do not exist, RLS is forced, and safe views omit sensitive fields
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('prompts', 'prompt_attempts', 'accepted_answers', 'score_entries')
  ) THEN
    RAISE EXCEPTION 'Unapproved table exists in public schema';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'game_sessions'
      AND column_name IN ('access_code', 'join_code', 'code_hash')
  ) THEN
    RAISE EXCEPTION 'Unapproved session-wide access code column exists on game_sessions';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'room_catalog'
      AND data_type = 'boolean'
  ) THEN
    RAISE EXCEPTION 'Unapproved Boolean column exists on room_catalog';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('my_seat', 'detective_result', 'detective_room_board')
      AND column_name IN ('question_count', 'final_question_count', 'secret_room_id')
  ) THEN
    RAISE EXCEPTION 'Student-readable view exposes question_count, final_question_count, or secret_room_id';
  END IF;

  IF pg_get_viewdef('public.detective_room_board'::regclass, true) ~* '\ysecrets\y' THEN
    RAISE EXCEPTION 'detective_room_board view definition must never reference secrets';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'At least one public table does not have ENABLE + FORCE ROW LEVEL SECURITY';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND (
        has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
        OR has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE')
      )
  ) THEN
    RAISE EXCEPTION 'Browser roles (anon, authenticated) must not hold write privileges (or anon SELECT) on public tables';
  END IF;

  IF has_table_privilege('authenticated', 'public.student_access_codes'::regclass, 'SELECT') THEN
    RAISE EXCEPTION 'authenticated role must not hold SELECT privilege on student_access_codes';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename IN ('student_access_codes', 'secrets')
    ) THEN
      RAISE EXCEPTION 'student_access_codes and secrets must never be published to supabase_realtime';
    END IF;
  END IF;
END;
$$;

-- 2. Seed deterministic fixture data inside this rolled-back transaction
DO $$
DECLARE
  v_teacher_a uuid := '11111111-1111-1111-1111-111111111111';
  v_teacher_b uuid := '22222222-2222-2222-2222-222222222222';
  v_session_a uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  v_cycle_a uuid := 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  v_student_det uuid := 'd1111111-1111-1111-1111-111111111111';
  v_student_sk uuid := 'e2222222-2222-2222-2222-222222222222';
  v_student_wait uuid := 'f3333333-3333-3333-3333-333333333333';
  v_pairing_1 uuid := '44444444-4444-4444-4444-444444444441';
  v_pairing_2 uuid := '44444444-4444-4444-4444-444444444442';
  v_round_1 uuid := '55555555-5555-5555-5555-555555555551';
  v_round_2 uuid := '55555555-5555-5555-5555-555555555552';
  v_room_1 uuid;
  v_room_2 uuid;
  v_i integer;
BEGIN
  -- Minimal auth.users stubs for FK satisfaction inside this rolled-back test transaction.
  -- Requires running as a privileged role (e.g. postgres in Supabase SQL Editor).
  INSERT INTO auth.users (
    id,
    instance_id,
    aud,
    role,
    email,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at
  )
  VALUES
    (
      v_teacher_a,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'phase2_teacher_a@test.local',
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      now(),
      now()
    ),
    (
      v_teacher_b,
      '00000000-0000-0000-0000-000000000000',
      'authenticated',
      'authenticated',
      'phase2_teacher_b@test.local',
      '{"provider":"email","providers":["email"]}'::jsonb,
      '{}'::jsonb,
      now(),
      now()
    )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (id, display_name)
  VALUES (v_teacher_a, 'Teacher A'), (v_teacher_b, 'Teacher B')
  ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name;

  INSERT INTO public.game_sessions (id, teacher_id, title, status, rules_version)
  VALUES (v_session_a, v_teacher_a, 'Test Session A', 'roster', 2);

  INSERT INTO public.rotation_cycles (id, session_id, cycle_number)
  VALUES (v_cycle_a, v_session_a, 1);

  INSERT INTO public.session_students (id, session_id, display_name)
  VALUES
    (v_student_det, v_session_a, 'Student Detective'),
    (v_student_sk, v_session_a, 'Student Secret Keeper'),
    (v_student_wait, v_session_a, 'Student Waiting');

  INSERT INTO public.student_access_codes (session_student_id, code_hash, expires_at, created_by_teacher_id)
  VALUES (v_student_det, 'verifier_stub_1', now() + interval '1 hour', v_teacher_a);

  -- Lock roster & build pairings (shift-by-one)
  UPDATE public.rotation_cycles SET roster_locked_at = now() WHERE id = v_cycle_a;
  UPDATE public.game_sessions SET status = 'in_round', started_at = now() WHERE id = v_session_a;

  INSERT INTO public.cycle_pairings (id, cycle_id, round_number, detective_student_id, secret_keeper_student_id, status)
  VALUES
    (v_pairing_1, v_cycle_a, 1, v_student_det, v_student_sk, 'in_progress'),
    (v_pairing_2, v_cycle_a, 2, v_student_sk, v_student_wait, 'pending');

  FOR v_i IN 1..10 LOOP
    INSERT INTO public.room_catalog (id, sort_order, image_key, label)
    VALUES (
      ('99999999-9999-9999-9999-9999999999' || lpad(v_i::text, 2, '0'))::uuid,
      v_i,
      'rooms/placeholder_' || v_i || '.jpg',
      'Room ' || v_i
    )
    ON CONFLICT (sort_order) DO NOTHING;
  END LOOP;

  SELECT id INTO v_room_1 FROM public.room_catalog WHERE sort_order = 1;
  SELECT id INTO v_room_2 FROM public.room_catalog WHERE sort_order = 2;

  INSERT INTO public.rounds (id, session_id, cycle_id, pairing_id, status, question_count)
  VALUES (v_round_1, v_session_a, v_cycle_a, v_pairing_1, 'active', 3);

  INSERT INTO public.round_assignments (round_id, session_student_id, game_role, assignment_status)
  VALUES
    (v_round_1, v_student_det, 'detective', 'active'),
    (v_round_1, v_student_sk, 'secret_keeper', 'active');

  INSERT INTO public.secrets (round_id, room_id, assignment_source)
  VALUES (v_round_1, v_room_1, 'random');

  INSERT INTO public.eliminations (round_id, room_id, session_student_id)
  VALUES (v_round_1, v_room_2, v_student_det);

  INSERT INTO public.final_guesses (round_id, session_student_id, room_id, attempt_number, is_correct)
  VALUES (v_round_1, v_student_det, v_room_2, 1, false);

  INSERT INTO public.game_events (session_id, round_id, event_type, visibility, payload)
  VALUES
    (v_session_a, v_round_1, 'secret_assigned', 'secret_keeper', jsonb_build_object('round_id', v_round_1, 'room_id', v_room_1)),
    (v_session_a, v_round_1, 'room_eliminated', 'detective', jsonb_build_object('round_id', v_round_1, 'room_id', v_room_2)),
    (v_session_a, v_round_1, 'question_count_changed', 'teacher', jsonb_build_object('round_id', v_round_1, 'question_count', 3));
END;
$$;

-- 3. Test Anonymous (anon): every table, view, secret_keeper_room(), and direct write must be denied
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
DO $$
DECLARE
  v_rel text;
  v_cnt integer;
BEGIN
  FOREACH v_rel IN ARRAY ARRAY[
    'profiles',
    'game_sessions',
    'session_students',
    'student_access_codes',
    'rotation_cycles',
    'cycle_pairings',
    'rounds',
    'round_assignments',
    'participation_records',
    'room_catalog',
    'secrets',
    'eliminations',
    'final_guesses',
    'game_events',
    'teacher_role_status',
    'teacher_secret_room',
    'leaderboard',
    'detective_room_board',
    'my_seat',
    'detective_result'
  ] LOOP
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.%I', v_rel) INTO v_cnt;
      RAISE EXCEPTION 'anon must not have SELECT privilege on public.%', v_rel;
    EXCEPTION WHEN insufficient_privilege THEN
      NULL;
    END;
  END LOOP;

  BEGIN
    SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
    RAISE EXCEPTION 'anon must not have EXECUTE privilege on public.secret_keeper_room()';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.game_sessions (teacher_id, title)
    VALUES ('11111111-1111-1111-1111-111111111111', 'Unauthorized');
    RAISE EXCEPTION 'anon must not INSERT into game_sessions';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;

-- 4. Test Secret Keeper credential (round active):
--    - 0 rows on all teacher/detective base tables & views
--    - insufficient_privilege on student_access_codes
--    - 1 row on secret_keeper_room() and my_seat
--    - Sees only secret_keeper visibility in game_events
SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"e2222222-2222-2222-2222-222222222222","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.profiles;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from profiles'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_sessions;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from game_sessions'; END IF;

  SELECT count(*) INTO v_cnt FROM public.session_students;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from session_students'; END IF;

  BEGIN
    SELECT count(*) INTO v_cnt FROM public.student_access_codes;
    RAISE EXCEPTION 'Secret Keeper must not have SELECT on student_access_codes';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  SELECT count(*) INTO v_cnt FROM public.rotation_cycles;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from rotation_cycles'; END IF;

  SELECT count(*) INTO v_cnt FROM public.cycle_pairings;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from cycle_pairings'; END IF;

  SELECT count(*) INTO v_cnt FROM public.rounds;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from rounds'; END IF;

  SELECT count(*) INTO v_cnt FROM public.round_assignments;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from round_assignments'; END IF;

  SELECT count(*) INTO v_cnt FROM public.participation_records;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from participation_records'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secrets;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from secrets'; END IF;

  SELECT count(*) INTO v_cnt FROM public.room_catalog;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from room_catalog'; END IF;

  SELECT count(*) INTO v_cnt FROM public.eliminations;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from eliminations'; END IF;

  SELECT count(*) INTO v_cnt FROM public.final_guesses;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from final_guesses'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_room_board;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from detective_room_board'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_result;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from detective_result'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_role_status;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from teacher_role_status'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_secret_room;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from teacher_secret_room'; END IF;

  SELECT count(*) INTO v_cnt FROM public.leaderboard;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 rows from leaderboard'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Secret Keeper must receive 1 row from secret_keeper_room() while active'; END IF;

  SELECT count(*) INTO v_cnt FROM public.my_seat WHERE game_role = 'secret_keeper' AND round_status = 'active';
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Secret Keeper must see own seat in my_seat'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_events WHERE visibility <> 'secret_keeper';
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper must see 0 non-secret_keeper events'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_events WHERE visibility = 'secret_keeper';
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Secret Keeper must see own secret_keeper event'; END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- 5. Test Detective credential (round active) & browser write denial across tables
SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"d1111111-1111-1111-1111-111111111111","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.room_catalog;
  IF v_cnt <> 10 THEN RAISE EXCEPTION 'Active Detective must see 10 rows from room_catalog'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_room_board;
  IF v_cnt <> 10 THEN RAISE EXCEPTION 'Active Detective must see 10 rooms on detective_room_board'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_room_board WHERE is_eliminated;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Active Detective must see 1 eliminated room on detective_room_board'; END IF;

  SELECT count(*) INTO v_cnt FROM public.eliminations;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Active Detective must see own round eliminations'; END IF;

  SELECT count(*) INTO v_cnt FROM public.final_guesses;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Active Detective must see own round final_guesses'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_result WHERE outcome IS NULL AND attempt_number = 1;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Active Detective must see attempt 1 with NULL outcome in detective_result'; END IF;

  SELECT count(*) INTO v_cnt FROM public.my_seat WHERE game_role = 'detective' AND round_status = 'active';
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Active Detective must see own seat in my_seat'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secrets;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from secrets'; END IF;

  SELECT count(*) INTO v_cnt FROM public.rounds;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from rounds'; END IF;

  SELECT count(*) INTO v_cnt FROM public.round_assignments;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from round_assignments'; END IF;

  SELECT count(*) INTO v_cnt FROM public.cycle_pairings;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from cycle_pairings'; END IF;

  SELECT count(*) INTO v_cnt FROM public.participation_records;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from participation_records'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_sessions;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from game_sessions'; END IF;

  SELECT count(*) INTO v_cnt FROM public.session_students;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from session_students'; END IF;

  SELECT count(*) INTO v_cnt FROM public.rotation_cycles;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from rotation_cycles'; END IF;

  SELECT count(*) INTO v_cnt FROM public.profiles;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from profiles'; END IF;

  BEGIN
    SELECT count(*) INTO v_cnt FROM public.student_access_codes;
    RAISE EXCEPTION 'Detective must not have SELECT on student_access_codes';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must receive 0 rows from secret_keeper_room()'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_role_status;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from teacher_role_status'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_secret_room;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from teacher_secret_room'; END IF;

  SELECT count(*) INTO v_cnt FROM public.leaderboard;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 rows from leaderboard'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_events WHERE visibility <> 'detective';
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective must see 0 non-detective events'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_events WHERE visibility = 'detective';
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Detective must see own detective event'; END IF;

  -- Browser write denial checks (INSERT / UPDATE / DELETE) on protected tables
  BEGIN
    INSERT INTO public.eliminations (round_id, room_id, session_student_id)
    VALUES ('55555555-5555-5555-5555-555555555551', '99999999-9999-9999-9999-999999999901', 'd1111111-1111-1111-1111-111111111111');
    RAISE EXCEPTION 'Browser client must not INSERT into eliminations directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.final_guesses (round_id, session_student_id, room_id, attempt_number, is_correct)
    VALUES ('55555555-5555-5555-5555-555555555551', 'd1111111-1111-1111-1111-111111111111', '99999999-9999-9999-9999-999999999901', 2, true);
    RAISE EXCEPTION 'Browser client must not INSERT into final_guesses directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.cycle_pairings (cycle_id, round_number, detective_student_id, secret_keeper_student_id)
    VALUES ('cccccccc-cccc-cccc-cccc-cccccccccccc', 3, 'e2222222-2222-2222-2222-222222222222', 'd1111111-1111-1111-1111-111111111111');
    RAISE EXCEPTION 'Browser client must not INSERT into cycle_pairings directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.secrets (round_id, room_id, assignment_source)
    VALUES ('55555555-5555-5555-5555-555555555551', '99999999-9999-9999-9999-999999999902', 'random');
    RAISE EXCEPTION 'Browser client must not INSERT into secrets directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.participation_records (cycle_id, round_id, session_student_id, game_role)
    VALUES ('cccccccc-cccc-cccc-cccc-cccccccccccc', '55555555-5555-5555-5555-555555555551', 'd1111111-1111-1111-1111-111111111111', 'detective');
    RAISE EXCEPTION 'Browser client must not INSERT into participation_records directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    INSERT INTO public.rounds (session_id, cycle_id, pairing_id, status)
    VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'cccccccc-cccc-cccc-cccc-cccccccccccc', '44444444-4444-4444-4444-444444444442', 'active');
    RAISE EXCEPTION 'Browser client must not INSERT into rounds directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    UPDATE public.eliminations SET undone_at = now();
    RAISE EXCEPTION 'Browser client must not UPDATE eliminations directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    DELETE FROM public.final_guesses;
    RAISE EXCEPTION 'Browser client must not DELETE final_guesses directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- 6. Test Waiting Student (no current seat): sees 0 rows everywhere including my_seat
SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"f3333333-3333-3333-3333-333333333333","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.room_catalog;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from room_catalog'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_room_board;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from detective_room_board'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from secret_keeper_room()'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secrets;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from secrets'; END IF;

  SELECT count(*) INTO v_cnt FROM public.eliminations;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from eliminations'; END IF;

  SELECT count(*) INTO v_cnt FROM public.final_guesses;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from final_guesses'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_events;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from game_events'; END IF;

  SELECT count(*) INTO v_cnt FROM public.my_seat;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student with no round assignment must see 0 rows from my_seat'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_result;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from detective_result'; END IF;

  SELECT count(*) INTO v_cnt FROM public.rounds;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from rounds'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_sessions;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from game_sessions'; END IF;

  SELECT count(*) INTO v_cnt FROM public.session_students;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from session_students'; END IF;

  SELECT count(*) INTO v_cnt FROM public.profiles;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from profiles'; END IF;

  SELECT count(*) INTO v_cnt FROM public.rotation_cycles;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from rotation_cycles'; END IF;

  SELECT count(*) INTO v_cnt FROM public.cycle_pairings;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from cycle_pairings'; END IF;

  SELECT count(*) INTO v_cnt FROM public.round_assignments;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from round_assignments'; END IF;

  SELECT count(*) INTO v_cnt FROM public.participation_records;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from participation_records'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_role_status;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from teacher_role_status'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_secret_room;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from teacher_secret_room'; END IF;

  SELECT count(*) INTO v_cnt FROM public.leaderboard;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Waiting student must see 0 rows from leaderboard'; END IF;

  BEGIN
    SELECT count(*) INTO v_cnt FROM public.student_access_codes;
    RAISE EXCEPTION 'Waiting student must not have SELECT on student_access_codes';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- 7. Test Teacher B (other teacher isolation) vs Teacher A (owning teacher)
SET LOCAL ROLE authenticated;
SELECT
  set_config('request.jwt.claims', '{"sub":"22222222-2222-2222-2222-222222222222"}', true),
  set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.profiles;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher B must see only own profile (1 row)'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_sessions;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 sessions owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.session_students;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 students owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.rotation_cycles;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 cycles owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.cycle_pairings;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 pairings owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.rounds;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 rounds owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.round_assignments;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 assignments owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.participation_records;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 participation rows owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secrets;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 secrets owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.eliminations;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 eliminations owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.final_guesses;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 final_guesses owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_events;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 game_events owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_secret_room;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 secret rooms owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_role_status;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 role statuses owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.leaderboard;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 leaderboard rows owned by Teacher A'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_room_board;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 detective_room_board rows'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_result;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 detective_result rows'; END IF;

  SELECT count(*) INTO v_cnt FROM public.my_seat;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 my_seat rows'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher B must see 0 secret_keeper_room() rows'; END IF;

  BEGIN
    SELECT count(*) INTO v_cnt FROM public.student_access_codes;
    RAISE EXCEPTION 'Teacher B must not have SELECT on student_access_codes';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

SET LOCAL ROLE authenticated;
SELECT
  set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true),
  set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.profiles;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher A must see own profile'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_sessions;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher A must see own session'; END IF;

  SELECT count(*) INTO v_cnt FROM public.session_students;
  IF v_cnt <> 3 THEN RAISE EXCEPTION 'Teacher A must see 3 session students'; END IF;

  BEGIN
    SELECT count(*) INTO v_cnt FROM public.student_access_codes;
    RAISE EXCEPTION 'Even owning teacher must not SELECT student_access_codes directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  SELECT count(*) INTO v_cnt FROM public.rotation_cycles;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher A must see own rotation_cycle'; END IF;

  SELECT count(*) INTO v_cnt FROM public.cycle_pairings;
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'Teacher A must see 2 cycle_pairings'; END IF;

  SELECT count(*) INTO v_cnt FROM public.rounds;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher A must see own round'; END IF;

  SELECT count(*) INTO v_cnt FROM public.round_assignments;
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'Teacher A must see 2 round_assignments'; END IF;

  SELECT count(*) INTO v_cnt FROM public.room_catalog;
  IF v_cnt <> 10 THEN RAISE EXCEPTION 'Teacher A must see 10 rooms in room_catalog'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secrets;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher A must see own round secret'; END IF;

  SELECT count(*) INTO v_cnt FROM public.eliminations;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher A must see own round eliminations'; END IF;

  SELECT count(*) INTO v_cnt FROM public.final_guesses;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher A must see own round final_guesses'; END IF;

  SELECT count(*) INTO v_cnt FROM public.game_events;
  IF v_cnt <> 3 THEN RAISE EXCEPTION 'Teacher A must see all 3 event visibilities in own session'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_secret_room;
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Teacher A must see own round secret room'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_role_status;
  IF v_cnt <> 6 THEN RAISE EXCEPTION 'Teacher A must see 2 role rows per student (3 * 2 = 6)'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_role_status WHERE role_status = 'temporarily_assigned';
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'Teacher A must see 2 temporarily_assigned role rows during active round'; END IF;

  SELECT count(*) INTO v_cnt FROM public.participation_records;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher A must see 0 participation_records before completion'; END IF;

  SELECT count(*) INTO v_cnt FROM public.leaderboard;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher A must see 0 leaderboard rows before completion'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_room_board;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher A must see 0 rows in student view detective_room_board'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_result;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher A must see 0 rows in student view detective_result'; END IF;

  SELECT count(*) INTO v_cnt FROM public.my_seat;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher A must see 0 rows in student view my_seat'; END IF;

  SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Teacher A must see 0 rows in secret_keeper_room()'; END IF;

  -- Teacher also cannot write directly to protected tables without RPC functions
  BEGIN
    UPDATE public.rounds SET question_count = 99;
    RAISE EXCEPTION 'Teacher browser role must not UPDATE rounds directly';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- 8. Test Paused State preserves active Detective & Secret Keeper read access
UPDATE public.rounds SET status = 'paused' WHERE id = '55555555-5555-5555-5555-555555555551';

SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"d1111111-1111-1111-1111-111111111111","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.room_catalog;
  IF v_cnt <> 10 THEN RAISE EXCEPTION 'Paused Detective must still see 10 rows in room_catalog'; END IF;
  SELECT count(*) INTO v_cnt FROM public.detective_room_board;
  IF v_cnt <> 10 THEN RAISE EXCEPTION 'Paused Detective must still see 10 rows in detective_room_board'; END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"e2222222-2222-2222-2222-222222222222","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Paused Secret Keeper must still see 1 row in secret_keeper_room()'; END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- 9. Test Round Completion revokes Detective room_catalog/board and Secret Keeper secret_keeper_room()
--    Assignments are intentionally left 'active' first to prove access stops on rounds.status alone.
UPDATE public.rounds
SET status = 'completed', final_question_count = 3, outcome = 'detective_won', ended_at = now()
WHERE id = '55555555-5555-5555-5555-555555555551';

SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"d1111111-1111-1111-1111-111111111111","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.room_catalog;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective room_catalog access must stop once round is completed'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_room_board;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Detective board access must stop once round is completed'; END IF;

  SELECT count(*) INTO v_cnt FROM public.detective_result WHERE outcome = 'detective_won';
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Detective must see completed outcome in detective_result'; END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"e2222222-2222-2222-2222-222222222222","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Secret Keeper secret_keeper_room() must return 0 rows once round is completed'; END IF;

  SELECT count(*) INTO v_cnt FROM public.my_seat WHERE round_status = 'completed';
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Secret Keeper must see safe round_status=completed in my_seat'; END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- Complete assignments & participation records, then verify leaderboard & teacher_role_status
UPDATE public.round_assignments
SET assignment_status = 'completed'
WHERE round_id = '55555555-5555-5555-5555-555555555551';

INSERT INTO public.participation_records (cycle_id, round_id, session_student_id, game_role)
VALUES
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', '55555555-5555-5555-5555-555555555551', 'd1111111-1111-1111-1111-111111111111', 'detective'),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc', '55555555-5555-5555-5555-555555555551', 'e2222222-2222-2222-2222-222222222222', 'secret_keeper');

SET LOCAL ROLE authenticated;
SELECT
  set_config('request.jwt.claims', '{"sub":"11111111-1111-1111-1111-111111111111"}', true),
  set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
DO $$
DECLARE
  v_score integer;
  v_cnt integer;
BEGIN
  SELECT count(*), max(detective_score) INTO v_cnt, v_score FROM public.leaderboard;
  IF v_cnt <> 1 OR v_score <> 3 THEN
    RAISE EXCEPTION 'Leaderboard must show 1 Detective row with detective_score = 3';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.participation_records;
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'Teacher A must see 2 participation_records'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_role_status WHERE role_status = 'completed';
  IF v_cnt <> 2 THEN RAISE EXCEPTION 'Teacher A must see 2 completed role rows after round completion'; END IF;

  SELECT count(*) INTO v_cnt FROM public.teacher_role_status WHERE role_status = 'not_completed';
  IF v_cnt <> 4 THEN RAISE EXCEPTION 'Teacher A must see 4 not_completed role rows after first round'; END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

-- 10. Test Round Abandonment revokes Detective & Secret Keeper room access on rounds.status alone
INSERT INTO public.rounds (id, session_id, cycle_id, pairing_id, status, question_count, ended_at)
VALUES (
  '55555555-5555-5555-5555-555555555552',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'cccccccc-cccc-cccc-cccc-cccccccccccc',
  '44444444-4444-4444-4444-444444444442',
  'abandoned',
  2,
  now()
);

INSERT INTO public.round_assignments (round_id, session_student_id, game_role, assignment_status)
VALUES
  ('55555555-5555-5555-5555-555555555552', 'e2222222-2222-2222-2222-222222222222', 'detective', 'active'),
  ('55555555-5555-5555-5555-555555555552', 'f3333333-3333-3333-3333-333333333333', 'secret_keeper', 'active');

INSERT INTO public.secrets (round_id, room_id, assignment_source)
SELECT '55555555-5555-5555-5555-555555555552', id, 'random'
FROM public.room_catalog WHERE sort_order = 1;

SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"e2222222-2222-2222-2222-222222222222","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.room_catalog;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Abandoned round Detective must see 0 rows in room_catalog'; END IF;
  SELECT count(*) INTO v_cnt FROM public.detective_room_board;
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Abandoned round Detective must see 0 rows in detective_room_board'; END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

SET LOCAL ROLE authenticated;
SELECT
  set_config(
    'request.jwt.claims',
    '{"sub":"00000000-0000-0000-0000-000000000000","session_student_id":"f3333333-3333-3333-3333-333333333333","session_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"}',
    true
  ),
  set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
DO $$
DECLARE v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.secret_keeper_room();
  IF v_cnt <> 0 THEN RAISE EXCEPTION 'Abandoned round Secret Keeper must receive 0 rows in secret_keeper_room()'; END IF;
  SELECT count(*) INTO v_cnt FROM public.my_seat WHERE round_status = 'abandoned';
  IF v_cnt <> 1 THEN RAISE EXCEPTION 'Abandoned round Secret Keeper must see round_status=abandoned in my_seat'; END IF;
END;
$$;
RESET ROLE;
SELECT set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

DO $$
BEGIN
  RAISE NOTICE 'PHASE 2 VERIFICATION PASSED';
END;
$$;

SELECT 'PHASE 2 VERIFICATION PASSED' AS verification_result;

ROLLBACK;
