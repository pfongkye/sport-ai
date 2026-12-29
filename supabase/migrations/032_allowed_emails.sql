-- ============================================================
-- Login allow-list editable in the admin portal (/admin).
--
-- Applied manually, NOT auto-run (migrate.yml or `docker exec -i sportai-db psql -U postgres -d postgres
-- -v ON_ERROR_STOP=1 < supabase/migrations/032_allowed_emails.sql`). Safe to re-run.
--
-- Who may sign in = the ALLOWED_EMAILS env variable UNION this table. When both are empty the
-- allow-list is off and every Google account may sign in (unchanged behaviour). ADMIN_EMAILS can always
-- sign in. Server only: RLS on, no policy, no grant to anon / authenticated.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.allowed_emails (
  email      text PRIMARY KEY CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  added_by   text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.allowed_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.allowed_emails FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.allowed_emails TO service_role;
