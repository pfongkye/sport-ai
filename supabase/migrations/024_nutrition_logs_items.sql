-- ============================================================
-- Nutrition phase 3: meal logging (text or photo) with deterministic macros
--
-- Applied manually, NOT auto-run. From the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/024_nutrition_logs_items.sql
-- Safe to re-run: columns, indexes and the table use IF NOT EXISTS, the function
-- is replaced and policies are dropped and recreated.
--
-- nutrition_logs (006) is kept. A log holds the CONFIRMED items:
--   items  = [{name, grams, confidence, food_id, macros}]  (macros come from
--            app code, never from a model; food_id/macros are null when the
--            food is unknown)
--   macros = {kcal, protein_g, carbs_g, fat_g, fiber_g}    (sum of known items)
-- Photos are analysed in memory and DISCARDED: photo_url stays NULL unless the
-- app is explicitly changed to keep them (that change must add its own storage bucket).
-- ============================================================

ALTER TABLE public.nutrition_logs ADD COLUMN IF NOT EXISTS items jsonb;
ALTER TABLE public.nutrition_logs ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'text';
ALTER TABLE public.nutrition_logs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'confirmed';
-- The athlete's local calendar day (logged_at is UTC and would split late meals).
ALTER TABLE public.nutrition_logs ADD COLUMN IF NOT EXISTS local_date date;

ALTER TABLE public.nutrition_logs DROP CONSTRAINT IF EXISTS nutrition_logs_source_check;
ALTER TABLE public.nutrition_logs
  ADD CONSTRAINT nutrition_logs_source_check CHECK (source IN ('text', 'photo'));
ALTER TABLE public.nutrition_logs DROP CONSTRAINT IF EXISTS nutrition_logs_status_check;
ALTER TABLE public.nutrition_logs
  ADD CONSTRAINT nutrition_logs_status_check CHECK (status IN ('draft', 'confirmed'));

-- Legacy rows: the UTC date of logged_at is the best available day (the athlete's timezone
-- is not known here), so a late-evening legacy meal may land on the next day.
UPDATE public.nutrition_logs SET local_date = logged_at::date WHERE local_date IS NULL;

CREATE INDEX IF NOT EXISTS nutrition_logs_user_local_date
  ON public.nutrition_logs (user_id, local_date);

-- ============================================================
-- Analysis log: the per-user daily cap on model calls (NUTRITION_ANALYZE_DAILY_CAP)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.nutrition_analyses (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nutrition_analyses_user_day
  ON public.nutrition_analyses (user_id, created_at DESC);

ALTER TABLE public.nutrition_analyses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "nutrition_analyses: users can view own" ON public.nutrition_analyses;
CREATE POLICY "nutrition_analyses: users can view own"
  ON public.nutrition_analyses FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "nutrition_analyses: users can insert own" ON public.nutrition_analyses;
CREATE POLICY "nutrition_analyses: users can insert own"
  ON public.nutrition_analyses FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- Atomic daily cap: count and insert under a per-user lock so concurrent requests cannot all pass.
CREATE OR REPLACE FUNCTION public.claim_nutrition_analysis(p_user_id uuid, p_cap int, p_day_start timestamptz)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  used int;
BEGIN
  IF p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'forbidden';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  SELECT count(*) INTO used
    FROM public.nutrition_analyses
    WHERE user_id = p_user_id AND created_at >= p_day_start;
  IF used >= p_cap THEN
    RETURN false;
  END IF;
  INSERT INTO public.nutrition_analyses (user_id) VALUES (p_user_id);
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_nutrition_analysis(uuid, int, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_nutrition_analysis(uuid, int, timestamptz) TO authenticated;
