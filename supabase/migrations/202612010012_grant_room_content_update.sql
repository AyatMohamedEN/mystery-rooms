-- Allow authenticated requests to update only the room content column.
-- Row Level Security still restricts the operation to teacher profiles.
BEGIN;
GRANT UPDATE (contents) ON public.room_catalog TO authenticated;
COMMIT;
