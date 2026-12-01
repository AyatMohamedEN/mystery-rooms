-- Permit teacher previews of the fixed private room library outside active rounds.
-- Student Detective / Secret Keeper access remains scoped to the active assignment.
BEGIN;
CREATE OR REPLACE FUNCTION app_private.can_read_room_image(p_image_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    p_image_key IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.room_catalog catalog_room
      WHERE catalog_room.image_key = p_image_key
    )
    AND (
      -- Teachers may preview/manage the permanent library outside a round.
      (
        app_private.current_session_student_id() IS NULL
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = app_private.current_teacher_id()
        )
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
$function$;
COMMIT;
