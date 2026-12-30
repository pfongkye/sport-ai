-- ============================================================
-- Athlete parameters (spec: .kiro/specs/athlete-profile-body-map, Req 1, 2, 7).
--   profiles.gender, profiles.calc_constant  gender and, for 'other' / 'unspecified', the
--                                            constant the athlete picks for calculations
--   health_consents   consent records: storing health data, sharing it with AI providers
--   athlete_metrics   dated values (weight, resting HR, max HR, body fat) with their source
--
-- Health data is special-category data (GDPR Art. 9). Writes to health_consents and
-- athlete_metrics go through the server with the service role, which applies the bounds and the
-- 10% deviation rule (app/src/lib/athlete/validate.ts) before writing. The athlete reads and
-- deletes own rows. The CHECK constraints and the consent trigger below hold even if a server
-- check is missed.
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/035_athlete_metrics.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Safe to re-run.
-- ============================================================

-- ── profiles: gender and the calculation constant ──────────────────────────────────────────────
-- Used for the Mifflin-St Jeor constant and the default body-map silhouette (Req 1.2, 1.3).
-- Owner RLS from 002 applies. calc_constant only makes sense when gender is not female or male.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS gender text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS calc_constant text;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_gender_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_gender_check
  CHECK (gender IS NULL OR gender IN ('female', 'male', 'other', 'unspecified'));

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_calc_constant_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_calc_constant_check
  CHECK (
    calc_constant IS NULL
    OR (calc_constant IN ('female', 'male') AND (gender IS NULL OR gender IN ('other', 'unspecified')))
  );

-- ── health_consents ────────────────────────────────────────────────────────────────────────────
-- One row per consent given. Withdrawing sets withdrawn_at; the row stays as the record that
-- consent was given (GDPR Art. 7(1)). At most one active row per athlete and kind.
--   health_data  store health values beyond date of birth, height and weight (Req 7.1)
--   ai_share     send health summaries to the athlete's AI provider (Req 7.2)
CREATE TABLE IF NOT EXISTS public.health_consents (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind         text        NOT NULL CHECK (kind IN ('health_data', 'ai_share')),
  version      text        NOT NULL CHECK (char_length(version) BETWEEN 1 AND 50),
  granted_at   timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz CHECK (withdrawn_at IS NULL OR withdrawn_at >= granted_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS health_consents_one_active
  ON public.health_consents (user_id, kind) WHERE withdrawn_at IS NULL;

ALTER TABLE public.health_consents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "health_consents: users can view own" ON public.health_consents;
CREATE POLICY "health_consents: users can view own"
  ON public.health_consents FOR SELECT USING (auth.uid() = user_id);

REVOKE ALL ON public.health_consents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.health_consents TO authenticated;
GRANT ALL ON public.health_consents TO service_role;

-- ── athlete_metrics ────────────────────────────────────────────────────────────────────────────
-- One value per athlete, day and metric. The latest date per metric is the current value.
-- Hard bounds (Req 2.6) are the same as METRIC_BOUNDS in app/src/lib/athlete/validate.ts.
-- confirmed_deviation records that the athlete confirmed a change of 10% or more (Req 2.5).
CREATE TABLE IF NOT EXISTS public.athlete_metrics (
  user_id             uuid         NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  date                date         NOT NULL,
  metric              text         NOT NULL
                      CHECK (metric IN ('weight_kg', 'resting_hr', 'max_hr', 'body_fat_pct')),
  value               numeric(6,2) NOT NULL,
  source              text         NOT NULL
                      CHECK (source IN ('formula', 'activity_observed', 'athlete_entered', 'medical_test')),
  confirmed_deviation boolean      NOT NULL DEFAULT false,
  created_at          timestamptz  NOT NULL DEFAULT now(),
  updated_at          timestamptz  NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, date, metric),
  CONSTRAINT athlete_metrics_bounds CHECK (
       (metric = 'weight_kg'    AND value BETWEEN 25  AND 250)
    OR (metric = 'resting_hr'   AND value BETWEEN 25  AND 120)
    OR (metric = 'max_hr'       AND value BETWEEN 120 AND 230)
    OR (metric = 'body_fat_pct' AND value BETWEEN 3   AND 60)
  )
);

-- Current value per metric: latest date first.
CREATE INDEX IF NOT EXISTS athlete_metrics_user_metric_date
  ON public.athlete_metrics (user_id, metric, date DESC);

DROP TRIGGER IF EXISTS set_updated_at ON public.athlete_metrics;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.athlete_metrics
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- Req 7.1: health values beyond weight need an active health_data consent. Weight is allowed
-- without it, like date of birth, height and weight on profiles today.
CREATE OR REPLACE FUNCTION public.athlete_metrics_require_consent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW.metric <> 'weight_kg' AND NOT EXISTS (
    SELECT 1 FROM public.health_consents c
    WHERE c.user_id = NEW.user_id AND c.kind = 'health_data' AND c.withdrawn_at IS NULL
  ) THEN
    RAISE EXCEPTION 'health_data consent required for metric %', NEW.metric
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS athlete_metrics_require_consent ON public.athlete_metrics;
CREATE TRIGGER athlete_metrics_require_consent
  BEFORE INSERT OR UPDATE ON public.athlete_metrics
  FOR EACH ROW EXECUTE PROCEDURE public.athlete_metrics_require_consent();

ALTER TABLE public.athlete_metrics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "athlete_metrics: users can view own" ON public.athlete_metrics;
CREATE POLICY "athlete_metrics: users can view own"
  ON public.athlete_metrics FOR SELECT USING (auth.uid() = user_id);

-- Req 7.5: the athlete can delete any of their values.
DROP POLICY IF EXISTS "athlete_metrics: users can delete own" ON public.athlete_metrics;
CREATE POLICY "athlete_metrics: users can delete own"
  ON public.athlete_metrics FOR DELETE USING (auth.uid() = user_id);

-- No INSERT / UPDATE for authenticated: writes go through the server (bounds, deviation, consent).
REVOKE ALL ON public.athlete_metrics FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.athlete_metrics TO authenticated;
GRANT ALL ON public.athlete_metrics TO service_role;

REVOKE ALL ON FUNCTION public.athlete_metrics_require_consent() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
