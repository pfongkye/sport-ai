-- ============================================================
-- Body map soreness ratings (spec: .kiro/specs/athlete-profile-body-map, Req 4.7 to 4.16, Req 7).
--   region_soreness   one rating (0 to 10) per athlete, region and local day
--
-- Health data is special-category data (GDPR Art. 9). Writes go through /api/body/soreness with
-- the service role, which validates the region, the bounds and the date. The athlete reads and
-- deletes own rows. The CHECK constraints and the consent trigger below hold even if a server
-- check is missed. No free-text note is stored.
--
-- The 36 region ids in the CHECK are the same as REGION_IDS in app/src/lib/body/regions.ts. The
-- test app/src/lib/body/region-soreness-migration.test.ts keeps them equal.
--
-- Applied manually, NOT auto-run. In production use the "Apply DB migrations" GitHub workflow
-- (migrate.yml, runs deploy/gcp/migrate.sh) or by hand from the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/037_region_soreness.sql
-- Do NOT use baseline_through for this file: it only records a file as applied without running it.
-- Needs 035 (health_consents). Safe to re-run.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.region_soreness (
  id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  local_date date        NOT NULL,
  region     text        NOT NULL
             CHECK (region IN (
                     'head', 'neck', 'chest',
                     'abdomen', 'thoracic_spine', 'lumbosacral',
                     'shoulder_left', 'shoulder_right', 'upper_arm_left',
                     'upper_arm_right', 'elbow_left', 'elbow_right',
                     'forearm_left', 'forearm_right', 'wrist_left',
                     'wrist_right', 'hand_left', 'hand_right',
                     'buttock_left', 'buttock_right', 'hip_groin_left',
                     'hip_groin_right', 'thigh_front_left', 'thigh_front_right',
                     'thigh_back_left', 'thigh_back_right', 'knee_left',
                     'knee_right', 'lower_leg_front_left', 'lower_leg_front_right',
                     'lower_leg_back_left', 'lower_leg_back_right', 'ankle_left',
                     'ankle_right', 'foot_left', 'foot_right'
             )),
  value      smallint    NOT NULL CHECK (value BETWEEN 0 AND 10),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT region_soreness_one_per_day UNIQUE (user_id, region, local_date)
);

-- Latest rating per region and the last 7 days: newest date first.
CREATE INDEX IF NOT EXISTS region_soreness_user_date
  ON public.region_soreness (user_id, local_date DESC);

DROP TRIGGER IF EXISTS set_updated_at ON public.region_soreness;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.region_soreness
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- Req 4.15, 7.1: every rating is health data and needs an active health_data consent.
CREATE OR REPLACE FUNCTION public.region_soreness_require_consent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.health_consents c
    WHERE c.user_id = NEW.user_id AND c.kind = 'health_data' AND c.withdrawn_at IS NULL
  ) THEN
    RAISE EXCEPTION 'health_data consent required for region soreness'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS region_soreness_require_consent ON public.region_soreness;
CREATE TRIGGER region_soreness_require_consent
  BEFORE INSERT OR UPDATE ON public.region_soreness
  FOR EACH ROW EXECUTE PROCEDURE public.region_soreness_require_consent();

ALTER TABLE public.region_soreness ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "region_soreness: users can view own" ON public.region_soreness;
CREATE POLICY "region_soreness: users can view own"
  ON public.region_soreness FOR SELECT USING (auth.uid() = user_id);

-- Req 7.5: the athlete can delete any of their ratings.
DROP POLICY IF EXISTS "region_soreness: users can delete own" ON public.region_soreness;
CREATE POLICY "region_soreness: users can delete own"
  ON public.region_soreness FOR DELETE USING (auth.uid() = user_id);

-- No INSERT / UPDATE for authenticated: writes go through the server (validation, consent).
REVOKE ALL ON public.region_soreness FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.region_soreness TO authenticated;
GRANT ALL ON public.region_soreness TO service_role;

REVOKE ALL ON FUNCTION public.region_soreness_require_consent() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst, 'reload schema';
