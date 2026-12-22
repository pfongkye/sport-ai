-- ============================================================
-- Weekly recommendation runs. One row per athlete and plan week: the state of the scheduled
-- habits agent run (status, attempts, backoff clock) and the stored replan PREVIEW the athlete
-- reviews. Written only by the cron route with the service role; the athlete can read own rows
-- and set seen_at. A scheduled run never applies anything.
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/029_weekly_agent_runs.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.weekly_agent_runs (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  week_start      date        NOT NULL,
  status          text        NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'gave_up')),
  attempts        smallint    NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz,
  last_error      text        CHECK (last_error IS NULL OR char_length(last_error) <= 500),
  preview         jsonb,
  seen_at         timestamptz,
  started_at      timestamptz,
  finished_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, week_start)
);

ALTER TABLE public.weekly_agent_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "weekly_agent_runs: users can view own" ON public.weekly_agent_runs;
CREATE POLICY "weekly_agent_runs: users can view own"
  ON public.weekly_agent_runs FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "weekly_agent_runs: users can mark own seen" ON public.weekly_agent_runs;
CREATE POLICY "weekly_agent_runs: users can mark own seen"
  ON public.weekly_agent_runs FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Explicit grants (column privileges are explicit since 025). No anon access, no insert or delete
-- for the athlete, and the only column the athlete may change is seen_at.
REVOKE ALL ON public.weekly_agent_runs FROM anon, authenticated;
-- last_error (provider error text) is deliberately not readable by the athlete.
GRANT SELECT (id, user_id, week_start, status, attempts, next_attempt_at, preview, seen_at, started_at, finished_at, created_at, updated_at)
  ON public.weekly_agent_runs TO authenticated;
GRANT UPDATE (seen_at) ON public.weekly_agent_runs TO authenticated;
GRANT ALL ON public.weekly_agent_runs TO service_role;

NOTIFY pgrst, 'reload schema';
