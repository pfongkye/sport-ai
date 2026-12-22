-- ============================================================
-- Daily subjective check-ins (mood, energy, soreness, sleep) used by the week replan agent.
-- One row per athlete and local day. Written from the replan form only; owner-scoped RLS.
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/027_daily_checkins.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.daily_checkins (
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date       date        NOT NULL,
  mood       smallint    NOT NULL CHECK (mood BETWEEN 1 AND 5),
  energy     smallint    NOT NULL CHECK (energy BETWEEN 1 AND 5),
  soreness   smallint    NOT NULL CHECK (soreness BETWEEN 1 AND 5),
  sleep_h    numeric(4,1) CHECK (sleep_h IS NULL OR (sleep_h >= 0 AND sleep_h <= 24)),
  notes      text        CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, date)
);

ALTER TABLE public.daily_checkins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_checkins: users can view own" ON public.daily_checkins;
CREATE POLICY "daily_checkins: users can view own"
  ON public.daily_checkins FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "daily_checkins: users can insert own" ON public.daily_checkins;
CREATE POLICY "daily_checkins: users can insert own"
  ON public.daily_checkins FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "daily_checkins: users can update own" ON public.daily_checkins;
CREATE POLICY "daily_checkins: users can update own"
  ON public.daily_checkins FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "daily_checkins: users can delete own" ON public.daily_checkins;
CREATE POLICY "daily_checkins: users can delete own"
  ON public.daily_checkins FOR DELETE USING (auth.uid() = user_id);

-- Explicit grants (column privileges are explicit since 025). No anon access.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daily_checkins TO authenticated;
GRANT ALL ON public.daily_checkins TO service_role;

NOTIFY pgrst, 'reload schema';
