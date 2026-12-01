-- Phase 2 Migration 0006: Realtime Publication
-- Rules version: 2 (aligned with project-docs/DATABASE_SCHEMA_0600987a.md & SECURITY_RULES_18d2b242.md)
--
-- Security rules:
--   - Do NOT publish student_access_codes
--   - Do NOT publish secrets (Secret Keeper receives secret_assigned via game_events
--     and room details via secret_keeper_room)
--   - In production/Supabase, Realtime respects RLS on published tables.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE
      public.game_sessions,
      public.session_students,
      public.cycle_pairings,
      public.rounds,
      public.round_assignments,
      public.participation_records,
      public.eliminations,
      public.final_guesses,
      public.game_events;
  END IF;
END;
$$;
