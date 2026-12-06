-- ============================================================
-- Nutrition phase 2: AI-generated recipe images
--
-- Applied manually, NOT auto-run. From the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/022_recipe_images.sql
-- Safe to re-run: the bucket is upserted, the table and indexes use IF NOT
-- EXISTS and policies are dropped and recreated.
--
-- Images are generated once per recipe (recipes are global, so every user sees
-- the same picture) by the app with the service role, which bypasses RLS for
-- the upload and for recipes.image_path. Authenticated users may only read.
-- ============================================================

-- Private bucket: the app streams images through /api/nutrition/image/[id].
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'recipe-images',
  'recipe-images',
  false,
  5242880, -- 5 MB
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Any signed-in user can read recipe images; there is no insert/update/delete
-- policy, so only the service role can write.
DROP POLICY IF EXISTS "recipe-images storage: authenticated can view" ON storage.objects;
CREATE POLICY "recipe-images storage: authenticated can view"
  ON storage.objects FOR SELECT
  TO authenticated
  USING (bucket_id = 'recipe-images');

-- ============================================================
-- Generation log: the per-user daily cap and the once-per-recipe guard
-- ============================================================

CREATE TABLE IF NOT EXISTS public.recipe_image_generations (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- the user whose request (and key) triggered the generation
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipe_id   uuid        NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  status      text        NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'done', 'failed')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Counts a user's attempts for the day.
CREATE INDEX IF NOT EXISTS recipe_image_generations_user_day
  ON public.recipe_image_generations (user_id, created_at DESC);
-- At most one live or finished generation per recipe, so concurrent requests
-- cannot generate (and pay for) the same image twice. Failed rows do not count.
CREATE UNIQUE INDEX IF NOT EXISTS recipe_image_generations_once
  ON public.recipe_image_generations (recipe_id)
  WHERE status IN ('pending', 'done');

ALTER TABLE public.recipe_image_generations ENABLE ROW LEVEL SECURITY;

-- Users see their own rows (for the cap); writes come from the service role only.
DROP POLICY IF EXISTS "recipe_image_generations: users can view own" ON public.recipe_image_generations;
CREATE POLICY "recipe_image_generations: users can view own"
  ON public.recipe_image_generations FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);
