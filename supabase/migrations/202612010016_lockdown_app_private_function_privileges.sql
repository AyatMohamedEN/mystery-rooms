-- Phase 12: keep app_private helpers internal and grant only the functions
-- required by authenticated RLS policies, views, and private Storage access.
BEGIN;

REVOKE USAGE ON SCHEMA app_private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA app_private TO authenticated, service_role;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app_private
  FROM PUBLIC, anon, authenticated;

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

-- Do not let future helper functions inherit PostgreSQL's default PUBLIC EXECUTE.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA app_private
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

COMMIT;
