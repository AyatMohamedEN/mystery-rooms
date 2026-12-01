-- Phase 12 security acceptance: Detective / Secret Keeper / outsider / anon isolation.
-- Run as postgres in Supabase SQL Editor. All fixture writes are rolled back.

BEGIN;

-- Internal helper schema must not grant direct execution to PUBLIC/anon/authenticated.
-- Restore only the read-only helper functions needed by authenticated RLS and views.
REVOKE USAGE ON SCHEMA app_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA app_private TO authenticated, service_role;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  app_private.current_teacher_id(),
  app_private.current_session_student_id(),
  app_private.current_student_session_id(),
  app_private.current_active_student_session_id(),
  app_private.is_session_teacher(uuid),
  app_private.is_active_or_paused_detective(),
  app_private.is_detective_for_round(uuid, boolean),
  app_private.is_secret_keeper_for_round(uuid, boolean),
  app_private.current_active_detective_round_id(),
  app_private.can_read_room_image(text)
TO authenticated;

DO $phase12$
DECLARE
  v_teacher uuid := gen_random_uuid();
  v_session uuid := gen_random_uuid();
  v_detective uuid := gen_random_uuid();
  v_secret_keeper uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_detective_auth uuid := gen_random_uuid();
  v_secret_keeper_auth uuid := gen_random_uuid();
  v_outsider_auth uuid := gen_random_uuid();
  v_detective_session uuid := gen_random_uuid();
  v_secret_keeper_session uuid := gen_random_uuid();
  v_outsider_session uuid := gen_random_uuid();
  v_access_code uuid := gen_random_uuid();
  v_detective_join uuid := gen_random_uuid();
  v_secret_keeper_join uuid := gen_random_uuid();
  v_outsider_join uuid := gen_random_uuid();
  v_cycle uuid := gen_random_uuid();
  v_pairing uuid := gen_random_uuid();
  v_round uuid;
  v_secret_room uuid;
  v_secret_image_key text;
BEGIN
  IF (SELECT count(*) FROM public.room_catalog) <> 10 THEN
    RAISE EXCEPTION 'Phase 12 tests require exactly 10 room_catalog rows';
  END IF;

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) VALUES (
    v_teacher, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'phase12_teacher_' || replace(v_teacher::text, '-', '') || '@tests.local',
    '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
  );

  INSERT INTO auth.users (
    id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) VALUES
    (v_detective_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'phase12_detective_' || replace(v_detective_auth::text, '-', '') || '@tests.local',
     '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb, '{}'::jsonb, now(), now()),
    (v_secret_keeper_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'phase12_keeper_' || replace(v_secret_keeper_auth::text, '-', '') || '@tests.local',
     '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb, '{}'::jsonb, now(), now()),
    (v_outsider_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'phase12_outsider_' || replace(v_outsider_auth::text, '-', '') || '@tests.local',
     '{"provider":"email","providers":["email"],"account_kind":"ephemeral_student"}'::jsonb, '{}'::jsonb, now(), now());

  INSERT INTO public.profiles (id, display_name, username)
  VALUES (v_teacher, 'Phase 12 Teacher', 'phase12_' || left(replace(v_teacher::text, '-', ''), 16))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.game_sessions (id, teacher_id, title, status, rules_version)
  VALUES (v_session, v_teacher, 'Phase 12 Security Test', 'roster', 2);

  INSERT INTO public.session_students (id, session_id, display_name)
  VALUES
    (v_detective, v_session, 'Phase 12 Detective'),
    (v_secret_keeper, v_session, 'Phase 12 Secret Keeper'),
    (v_outsider, v_session, 'Phase 12 Waiting Student');

  INSERT INTO public.session_access_codes (id, session_id, code_hash, created_by_teacher_id)
  VALUES (v_access_code, v_session, md5(v_session::text), v_teacher);

  INSERT INTO public.session_join_requests (
    id, session_id, session_student_id, access_code_id, status, claim_secret_hash
  ) VALUES
    (v_detective_join, v_session, v_detective, v_access_code, 'approved', md5(v_detective::text)),
    (v_secret_keeper_join, v_session, v_secret_keeper, v_access_code, 'approved', md5(v_secret_keeper::text)),
    (v_outsider_join, v_session, v_outsider, v_access_code, 'approved', md5(v_outsider::text));

  INSERT INTO public.student_sessions (
    id, session_id, session_student_id, join_request_id, auth_user_id, expires_at
  ) VALUES
    (v_detective_session, v_session, v_detective, v_detective_join, v_detective_auth, now() + interval '30 minutes'),
    (v_secret_keeper_session, v_session, v_secret_keeper, v_secret_keeper_join, v_secret_keeper_auth, now() + interval '30 minutes'),
    (v_outsider_session, v_session, v_outsider, v_outsider_join, v_outsider_auth, now() + interval '30 minutes');

  INSERT INTO public.rotation_cycles (id, session_id, cycle_number, roster_locked_at)
  VALUES (v_cycle, v_session, 1, now());

  INSERT INTO public.cycle_pairings (
    id, cycle_id, round_number, detective_student_id, secret_keeper_student_id, status
  ) VALUES (v_pairing, v_cycle, 1, v_detective, v_secret_keeper, 'pending');

  UPDATE public.game_sessions SET status = 'scheduled' WHERE id = v_session;

  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', v_teacher::text, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_teacher::text, true);

  v_round := public.start_round(v_session, gen_random_uuid());

  SELECT s.room_id, rc.image_key
    INTO v_secret_room, v_secret_image_key
    FROM public.secrets s
    JOIN public.room_catalog rc ON rc.id = s.room_id
   WHERE s.round_id = v_round;

  PERFORM set_config('app.phase12_teacher', v_teacher::text, true);
  PERFORM set_config('app.phase12_session', v_session::text, true);
  PERFORM set_config('app.phase12_detective', v_detective::text, true);
  PERFORM set_config('app.phase12_secret_keeper', v_secret_keeper::text, true);
  PERFORM set_config('app.phase12_outsider', v_outsider::text, true);
  PERFORM set_config('app.phase12_detective_auth', v_detective_auth::text, true);
  PERFORM set_config('app.phase12_secret_keeper_auth', v_secret_keeper_auth::text, true);
  PERFORM set_config('app.phase12_outsider_auth', v_outsider_auth::text, true);
  PERFORM set_config('app.phase12_detective_session', v_detective_session::text, true);
  PERFORM set_config('app.phase12_secret_keeper_session', v_secret_keeper_session::text, true);
  PERFORM set_config('app.phase12_outsider_session', v_outsider_session::text, true);
  PERFORM set_config('app.phase12_round', v_round::text, true);
  PERFORM set_config('app.phase12_secret_room', v_secret_room::text, true);
  PERFORM set_config('app.phase12_secret_image_key', v_secret_image_key, true);
END;
$phase12$;

-- Browser role privilege invariants and the authenticated Detective context.
SET LOCAL ROLE authenticated;

SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', current_setting('app.phase12_detective_auth'),
    'role', 'authenticated',
    'student_session_id', current_setting('app.phase12_detective_session'),
    'session_student_id', current_setting('app.phase12_detective'),
    'game_session_id', current_setting('app.phase12_session')
  )::text,
  true
);
SELECT set_config('request.jwt.claim.sub', current_setting('app.phase12_detective_auth'), true);

DO $$
DECLARE
  v_count integer;
  v_room uuid;
BEGIN
  SELECT count(*) INTO v_count FROM public.room_catalog;
  IF v_count <> 10 THEN RAISE EXCEPTION 'Active Detective must read all 10 room catalog rows'; END IF;

  SELECT count(*) INTO v_count FROM public.detective_room_board;
  IF v_count <> 10 THEN RAISE EXCEPTION 'Active Detective board must contain all 10 rooms'; END IF;

  SELECT count(*) INTO v_count FROM public.secrets;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Detective must not read secrets'; END IF;

  SELECT count(*) INTO v_count FROM public.secret_keeper_room();
  IF v_count <> 0 THEN RAISE EXCEPTION 'Detective must not read secret_keeper_room'; END IF;

  SELECT count(*) INTO v_count FROM storage.objects WHERE bucket_id = 'room-images';
  IF v_count <> 10 THEN RAISE EXCEPTION 'Active Detective should receive image access to all 10 room objects'; END IF;

  SELECT count(*) INTO v_count FROM public.my_seat
   WHERE assignment_status = 'active' AND game_role = 'detective';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Detective must see only their own active seat'; END IF;

  SELECT count(*) INTO v_count FROM public.detective_result;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Detective result view should return only the Detective own result row'; END IF;

  SELECT id INTO v_room FROM public.room_catalog ORDER BY sort_order LIMIT 1;
  PERFORM public.eliminate_room(
    current_setting('app.phase12_round')::uuid,
    v_room,
    gen_random_uuid()
  );

  SELECT count(*) INTO v_count FROM public.detective_room_board
   WHERE room_id = v_room AND is_eliminated;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Detective elimination mark should be visible on the board'; END IF;

  PERFORM public.undo_elimination(current_setting('app.phase12_round')::uuid, v_room);

  SELECT count(*) INTO v_count FROM public.detective_room_board
   WHERE room_id = v_room AND is_eliminated;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Detective undo should remove the active X mark'; END IF;

  BEGIN
    PERFORM public.set_question_count(current_setting('app.phase12_round')::uuid, 9, NULL);
    RAISE EXCEPTION 'Detective unexpectedly changed the teacher Question Counter';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Detective unexpectedly changed the teacher Question Counter' THEN RAISE; END IF;
  END;
END;
$$;

-- Secret Keeper context: only the one secret image is available.
SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', current_setting('app.phase12_secret_keeper_auth'),
    'role', 'authenticated',
    'student_session_id', current_setting('app.phase12_secret_keeper_session'),
    'session_student_id', current_setting('app.phase12_secret_keeper'),
    'game_session_id', current_setting('app.phase12_session')
  )::text,
  true
);
SELECT set_config('request.jwt.claim.sub', current_setting('app.phase12_secret_keeper_auth'), true);

DO $$
DECLARE
  v_count integer;
  v_room uuid;
BEGIN
  SELECT count(*) INTO v_count FROM public.room_catalog;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Secret Keeper must not directly read room_catalog'; END IF;

  SELECT count(*) INTO v_count FROM public.secrets;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Secret Keeper must not directly read secrets'; END IF;

  SELECT count(*) INTO v_count FROM public.secret_keeper_room();
  IF v_count <> 1 THEN RAISE EXCEPTION 'Secret Keeper must receive exactly one assigned room'; END IF;

  SELECT room_id INTO v_room FROM public.secret_keeper_room();
  IF v_room::text <> current_setting('app.phase12_secret_room') THEN
    RAISE EXCEPTION 'Secret Keeper room must match the teacher secret room';
  END IF;

  SELECT count(*) INTO v_count FROM storage.objects WHERE bucket_id = 'room-images';
  IF v_count <> 1 THEN RAISE EXCEPTION 'Secret Keeper should receive access to exactly one room image'; END IF;

  SELECT count(*) INTO v_count FROM storage.objects
   WHERE bucket_id = 'room-images'
     AND name = current_setting('app.phase12_secret_image_key');
  IF v_count <> 1 THEN RAISE EXCEPTION 'Secret Keeper storage access must match the assigned secret image'; END IF;

  SELECT count(*) INTO v_count FROM public.detective_room_board;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Secret Keeper must not read the Detective board'; END IF;

  SELECT count(*) INTO v_count FROM public.detective_result;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Secret Keeper must not read Detective guesses or outcome'; END IF;

  BEGIN
    PERFORM public.eliminate_room(
      current_setting('app.phase12_round')::uuid,
      current_setting('app.phase12_secret_room')::uuid,
      gen_random_uuid()
    );
    RAISE EXCEPTION 'Secret Keeper unexpectedly eliminated a room';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Secret Keeper unexpectedly eliminated a room' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.submit_final_guess(
      current_setting('app.phase12_round')::uuid,
      current_setting('app.phase12_secret_room')::uuid
    );
    RAISE EXCEPTION 'Secret Keeper unexpectedly submitted a final guess';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Secret Keeper unexpectedly submitted a final guess' THEN RAISE; END IF;
  END;

  BEGIN
    PERFORM public.set_question_count(current_setting('app.phase12_round')::uuid, 9, NULL);
    RAISE EXCEPTION 'Secret Keeper unexpectedly changed the Question Counter';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Secret Keeper unexpectedly changed the Question Counter' THEN RAISE; END IF;
  END;
END;
$$;

-- A joined student with no current role seat cannot read either room.
SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', current_setting('app.phase12_outsider_auth'),
    'role', 'authenticated',
    'student_session_id', current_setting('app.phase12_outsider_session'),
    'session_student_id', current_setting('app.phase12_outsider'),
    'game_session_id', current_setting('app.phase12_session')
  )::text,
  true
);
SELECT set_config('request.jwt.claim.sub', current_setting('app.phase12_outsider_auth'), true);

DO $$
DECLARE v_count integer;
BEGIN
  SELECT count(*) INTO v_count FROM public.my_seat;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Student without a current seat must see no my_seat rows'; END IF;
  SELECT count(*) INTO v_count FROM public.room_catalog;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Student without a seat must not read room_catalog'; END IF;
  SELECT count(*) INTO v_count FROM public.secret_keeper_room();
  IF v_count <> 0 THEN RAISE EXCEPTION 'Student without a seat must not read secret_keeper_room'; END IF;
  SELECT count(*) INTO v_count FROM public.detective_room_board;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Student without a seat must not read detective_room_board'; END IF;
  SELECT count(*) INTO v_count FROM public.game_events;
  IF v_count <> 0 THEN RAISE EXCEPTION 'Student without a seat must not read game events'; END IF;
END;
$$;

-- Anonymous callers have no direct read or protected RPC privileges.
RESET ROLE;
SET LOCAL ROLE anon;
DO $anoncheck$
BEGIN
  IF has_table_privilege('anon', 'public.room_catalog', 'SELECT')
     OR has_table_privilege('anon', 'public.secrets', 'SELECT')
     OR has_table_privilege('anon', 'public.game_events', 'SELECT') THEN
    RAISE EXCEPTION 'Anonymous callers must not have game table SELECT privileges';
  END IF;
  IF has_function_privilege('anon', 'public.secret_keeper_room()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.eliminate_room(uuid,uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.submit_final_guess(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous callers must not execute protected game RPCs';
  END IF;
END;
$anoncheck$;

-- Check internal helper grants as postgres (the anon role has no schema USAGE).
RESET ROLE;
DO $apppriv$
BEGIN
  IF has_schema_privilege('anon', 'app_private', 'USAGE')
     OR has_function_privilege('anon', 'app_private.handle_new_teacher_user()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'app_private.handle_new_teacher_user()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Internal app_private schema or trigger helpers must not be directly callable by browser roles';
  END IF;
END;
$apppriv$;

-- Return to the trusted teacher, abandon the round, then prove all new student
-- image access stops and the Secret Keeper receives only a safe status event.
RESET ROLE;
SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object('sub', current_setting('app.phase12_teacher'), 'role', 'authenticated')::text,
  true
);
SELECT set_config('request.jwt.claim.sub', current_setting('app.phase12_teacher'), true);
SELECT public.abandon_round(current_setting('app.phase12_round')::uuid);

SET LOCAL ROLE authenticated;
SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', current_setting('app.phase12_secret_keeper_auth'),
    'role', 'authenticated',
    'student_session_id', current_setting('app.phase12_secret_keeper_session'),
    'session_student_id', current_setting('app.phase12_secret_keeper'),
    'game_session_id', current_setting('app.phase12_session')
  )::text,
  true
);
SELECT set_config('request.jwt.claim.sub', current_setting('app.phase12_secret_keeper_auth'), true);

DO $$
DECLARE
  v_count integer;
  v_payload jsonb;
BEGIN
  SELECT count(*) INTO v_count FROM public.secret_keeper_room();
  IF v_count <> 0 THEN RAISE EXCEPTION 'Secret Keeper must lose room access after abandonment'; END IF;

  SELECT count(*) INTO v_count FROM storage.objects WHERE bucket_id = 'room-images';
  IF v_count <> 0 THEN RAISE EXCEPTION 'Secret Keeper must lose new storage object access after abandonment'; END IF;

  SELECT payload INTO v_payload
  FROM public.game_events
  WHERE round_id = current_setting('app.phase12_round')::uuid
    AND event_type = 'secret_keeper_round_ended'
    AND visibility = 'secret_keeper';

  IF v_payload IS NULL OR v_payload->>'round_status' <> 'abandoned' THEN
    RAISE EXCEPTION 'Secret Keeper must receive the safe abandoned status event';
  END IF;

  IF v_payload ?| ARRAY['room_id', 'secret_room_id', 'guess', 'guesses', 'final_question_count', 'question_count'] THEN
    RAISE EXCEPTION 'Secret Keeper end event contains forbidden sensitive data';
  END IF;
END;
$$;

RESET ROLE;

-- All public base tables remain FORCE RLS, browser roles have no direct writes,
-- and secrets are not published to Realtime.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION 'Every public base table must have ENABLE and FORCE RLS';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE')
  ) THEN
    RAISE EXCEPTION 'Authenticated browser role must not hold direct table write privileges';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')
  ) THEN
    RAISE EXCEPTION 'Anonymous browser role must not hold direct table privileges';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'secrets'
  ) THEN
    RAISE EXCEPTION 'The secrets table must not be published to Realtime';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'detective_result'
      AND column_name IN ('final_question_count', 'secret_room_id')
  ) THEN
    RAISE EXCEPTION 'detective_result must not expose final score or secret room id';
  END IF;
END;
$$;

ROLLBACK;

SELECT 'PHASE 12 SECURITY VERIFICATION PASSED' AS result;
