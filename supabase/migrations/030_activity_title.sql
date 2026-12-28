-- ============================================================
-- Optional short title for an activity (the detail header and the list heading).
-- NULL means "no title": the app shows the sport label and keeps `notes` as the description.
-- Existing rows are untouched.
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/030_activity_title.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Safe to re-run. Apply it BEFORE deploying the app: the list, detail and manual-entry code select
-- and write `title`.
--
-- No new grants or policies: the existing table-level activities policies and grants (003) cover
-- the new column, including the UPDATE policy used by PATCH /api/activities/[id].
-- ============================================================

ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS title text;

ALTER TABLE public.activities DROP CONSTRAINT IF EXISTS activities_title_length_check;
ALTER TABLE public.activities
  ADD CONSTRAINT activities_title_length_check
  CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 120);
