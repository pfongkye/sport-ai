-- ============================================================
-- Nutrition phase 3: meal logging (text or photo) with deterministic macros
--
-- Applied manually, NOT auto-run. From the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/024_nutrition_logs_items.sql
-- Safe to re-run: columns, indexes and the table use IF NOT EXISTS, the bucket
-- is upserted and policies are dropped and recreated.
--
-- nutrition_logs (006) is kept. A log holds the CONFIRMED items:
--   items  = [{name, grams, confidence, food_id, macros}]  (macros come from
--            app code, never from a model; food_id/macros are null when the
--            food is unknown)
--   macros = {kcal, protein_g, carbs_g, fat_g, fiber_g}    (sum of known items)
-- Photos are analysed in memory and DISCARDED: photo_url stays NULL unless the
-- app is explicitly changed to keep them (then they go to `meal-photos`).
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

UPDATE public.nutrition_logs SET local_date = logged_at::date WHERE local_date IS NULL;

CREATE INDEX IF NOT EXISTS nutrition_logs_user_local_date
  ON public.nutrition_logs (user_id, local_date);

-- ============================================================
-- Private bucket for meal photos (only used if photos are ever kept).
-- Service role writes (no insert/update/delete policy); owners read their own
-- folder: <user_id>/<file>.
-- ============================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'meal-photos',
  'meal-photos',
  false,
  5242880, -- 5 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "meal-photos storage: users can view own" ON storage.objects;
CREATE POLICY "meal-photos storage: users can view own"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'meal-photos'
    AND auth.uid()::text = (storage.foldername(name))[1]
  );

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
