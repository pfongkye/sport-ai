-- ============================================================
-- Strava connections: keep the encrypted OAuth tokens out of reach of the browser role.
--
-- 011 created public.strava_connections with owner RLS but never removed the table-level
-- privileges that Supabase grants to `anon` and `authenticated` by default. The athlete's
-- cookie-bound client could therefore read access_token_enc and refresh_token_enc of their own
-- row. This migration removes those privileges and grants back only what the cookie client uses
-- (same pattern as 025 for user_settings.ai_api_key_enc).
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh; run it with dry_run first) or by hand from the repo
-- root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/036_strava_token_grants.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Safe to re-run. It works before or after the app change that stops selecting expires_at from
-- the cookie client.
--
-- After this migration:
--   anon           no privilege on the table.
--   authenticated  SELECT on the non-secret columns listed below (owner RLS from 011 still
--                  applies), and DELETE of the own row (the disconnect route deletes with the
--                  cookie client). No INSERT, no UPDATE, no SELECT on access_token_enc,
--                  refresh_token_enc or expires_at.
--   service_role   unchanged: full access (BYPASSRLS). The app writes and reads the tokens only
--                  through it (saveConnection, getValidAccessToken, markSynced, webhook).
--
-- Postgres column privileges only work when the table-level grant is removed first. REVOKE ALL
-- also removes TRUNCATE, REFERENCES and TRIGGER, which RLS does not guard, and clears any column
-- privilege granted by an earlier run, so the grants below are the complete list.
-- ============================================================

REVOKE ALL ON public.strava_connections FROM anon, authenticated;

GRANT SELECT (
  user_id,
  athlete_id,
  scope,
  athlete_firstname,
  athlete_lastname,
  athlete_username,
  last_synced_at,
  created_at,
  updated_at
) ON public.strava_connections TO authenticated;

GRANT DELETE ON public.strava_connections TO authenticated;

NOTIFY pgrst, 'reload schema';
