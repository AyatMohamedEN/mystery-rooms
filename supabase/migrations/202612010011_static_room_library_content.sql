-- Persistent teacher-managed content for the fixed room catalogue.
BEGIN;
ALTER TABLE public.room_catalog
  ADD COLUMN IF NOT EXISTS contents text[] NOT NULL DEFAULT '{}'::text[];

DROP POLICY IF EXISTS room_catalog_teacher_update_contents ON public.room_catalog;

CREATE POLICY room_catalog_teacher_update_contents
ON public.room_catalog
FOR UPDATE
TO authenticated
USING (
  app_private.current_session_student_id() IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = app_private.current_teacher_id()
  )
)
WITH CHECK (
  app_private.current_session_student_id() IS NULL
  AND EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = app_private.current_teacher_id()
  )
);
COMMIT;
