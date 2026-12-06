-- ============================================================
-- Nutrition phase 1: recipes, likes, suggestions, dietary preferences
--
-- Applied manually, NOT auto-run. From the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/021_recipes.sql
-- Safe to re-run: tables/indexes use IF NOT EXISTS, policies are dropped and
-- recreated, seed recipes use fixed ids with ON CONFLICT DO NOTHING.
--
-- Visibility:
--   global  readable by every authenticated user (seed and curated recipes)
--   private readable only by its owner
--   shared  readable by every authenticated user, editable only by its owner
-- Only the owner may insert/update/delete a recipe, and users cannot create
-- global ones. The seed block at the bottom is GENERATED from
-- app/src/lib/nutrition/seed-recipes.ts; do not edit it by hand (a vitest
-- test fails when they drift). Regenerate with:
--   UPDATE_SEED_SQL=1 npx vitest run src/lib/nutrition/seed-sql.test.ts
-- ============================================================

CREATE TABLE IF NOT EXISTS public.recipes (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- NULL for global seed recipes
  owner_id          uuid        REFERENCES auth.users(id) ON DELETE CASCADE,
  title             text        NOT NULL,
  description       text,
  -- [{name, quantity, unit}]
  ingredients       jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- ["step 1", "step 2"]
  steps             jsonb       NOT NULL DEFAULT '[]'::jsonb,
  -- {kcal, protein_g, carbs_g, fat_g} per serving
  macros            jsonb       NOT NULL,
  day_types         text[]      NOT NULL DEFAULT '{}'
                                CHECK (day_types <@ ARRAY['rest', 'easy', 'quality', 'long', 'strength']),
  meal_slot         text        NOT NULL
                                CHECK (meal_slot IN ('pre', 'during', 'post', 'main')),
  diet_tags         text[]      NOT NULL DEFAULT '{}',
  allergens         text[]      NOT NULL DEFAULT '{}',
  tags              text[]      NOT NULL DEFAULT '{}',
  emoji             text,
  -- storage path of the generated image (phase 2); NULL until generated
  image_path        text,
  source            text        NOT NULL DEFAULT 'user'
                                CHECK (source IN ('ai', 'user', 'seed')),
  visibility        text        NOT NULL DEFAULT 'private'
                                CHECK (visibility IN ('global', 'private', 'shared')),
  -- the recipe this one was adapted from
  parent_recipe_id  uuid        REFERENCES public.recipes(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),

  -- only seed/curated recipes have no owner, and only they are global
  CHECK ((owner_id IS NULL AND visibility = 'global') OR (owner_id IS NOT NULL AND visibility <> 'global'))
);

CREATE INDEX IF NOT EXISTS recipes_slot_visibility
  ON public.recipes (meal_slot, visibility);
CREATE INDEX IF NOT EXISTS recipes_owner
  ON public.recipes (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS recipes_parent
  ON public.recipes (parent_recipe_id) WHERE parent_recipe_id IS NOT NULL;

ALTER TABLE public.recipes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "recipes: users can view visible" ON public.recipes;
CREATE POLICY "recipes: users can view visible"
  ON public.recipes FOR SELECT
  TO authenticated
  USING (visibility IN ('global', 'shared') OR auth.uid() = owner_id);

DROP POLICY IF EXISTS "recipes: users can insert own" ON public.recipes;
CREATE POLICY "recipes: users can insert own"
  ON public.recipes FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = owner_id AND visibility <> 'global' AND source <> 'seed');

DROP POLICY IF EXISTS "recipes: users can update own" ON public.recipes;
CREATE POLICY "recipes: users can update own"
  ON public.recipes FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id AND visibility <> 'global' AND source <> 'seed');

DROP POLICY IF EXISTS "recipes: users can delete own" ON public.recipes;
CREATE POLICY "recipes: users can delete own"
  ON public.recipes FOR DELETE
  TO authenticated
  USING (auth.uid() = owner_id);

-- ============================================================
-- Recipe likes
-- ============================================================

CREATE TABLE IF NOT EXISTS public.recipe_likes (
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipe_id   uuid        NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, recipe_id)
);

CREATE INDEX IF NOT EXISTS recipe_likes_recipe
  ON public.recipe_likes (recipe_id);

ALTER TABLE public.recipe_likes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "recipe_likes: users can view own" ON public.recipe_likes;
CREATE POLICY "recipe_likes: users can view own"
  ON public.recipe_likes FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "recipe_likes: users can insert own" ON public.recipe_likes;
CREATE POLICY "recipe_likes: users can insert own"
  ON public.recipe_likes FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    -- the recipe must be visible to the caller (recipes RLS applies inside this subquery)
    AND EXISTS (SELECT 1 FROM public.recipes r WHERE r.id = recipe_id)
  );

DROP POLICY IF EXISTS "recipe_likes: users can delete own" ON public.recipe_likes;
CREATE POLICY "recipe_likes: users can delete own"
  ON public.recipe_likes FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- Like totals for ranking. RLS hides other users' likes, so this returns only
-- aggregate counts (never user ids) and only for recipes the caller can see.
CREATE OR REPLACE FUNCTION public.recipe_like_counts(recipe_ids uuid[])
RETURNS TABLE (recipe_id uuid, like_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT l.recipe_id, count(*)::bigint
  FROM public.recipe_likes l
  JOIN public.recipes r ON r.id = l.recipe_id
  WHERE l.recipe_id = ANY (recipe_ids)
    AND (r.visibility IN ('global', 'shared') OR r.owner_id = auth.uid())
  GROUP BY l.recipe_id;
$$;

REVOKE ALL ON FUNCTION public.recipe_like_counts(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.recipe_like_counts(uuid[]) TO authenticated;

-- ============================================================
-- Recipe suggestions (history used for freshness and skip penalties)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.recipe_suggestions (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipe_id       uuid        NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  suggested_date  date        NOT NULL,
  meal_slot       text        NOT NULL
                              CHECK (meal_slot IN ('pre', 'during', 'post', 'main')),
  day_type        text        NOT NULL
                              CHECK (day_type IN ('rest', 'easy', 'quality', 'long', 'strength')),
  action          text        NOT NULL DEFAULT 'suggested'
                              CHECK (action IN ('suggested', 'skipped', 'liked', 'cooked')),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS recipe_suggestions_user_date
  ON public.recipe_suggestions (user_id, suggested_date DESC);
-- One row per recipe/slot/day per user; concurrent logging is skipped, not duplicated.
CREATE UNIQUE INDEX IF NOT EXISTS recipe_suggestions_unique_day
  ON public.recipe_suggestions (user_id, recipe_id, suggested_date, meal_slot);
CREATE INDEX IF NOT EXISTS recipe_suggestions_recipe
  ON public.recipe_suggestions (recipe_id);

ALTER TABLE public.recipe_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "recipe_suggestions: users can view own" ON public.recipe_suggestions;
CREATE POLICY "recipe_suggestions: users can view own"
  ON public.recipe_suggestions FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "recipe_suggestions: users can insert own" ON public.recipe_suggestions;
CREATE POLICY "recipe_suggestions: users can insert own"
  ON public.recipe_suggestions FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "recipe_suggestions: users can update own" ON public.recipe_suggestions;
CREATE POLICY "recipe_suggestions: users can update own"
  ON public.recipe_suggestions FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "recipe_suggestions: users can delete own" ON public.recipe_suggestions;
CREATE POLICY "recipe_suggestions: users can delete own"
  ON public.recipe_suggestions FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

-- ============================================================
-- Dietary preferences (one row per user)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.user_nutrition_preferences (
  user_id     uuid        PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  diet        text        NOT NULL DEFAULT 'omnivore'
                          CHECK (diet IN ('omnivore', 'vegetarian', 'vegan', 'pescatarian')),
  -- hard exclusions (allergen tags such as 'nuts', 'gluten')
  allergies   text[]      NOT NULL DEFAULT '{}',
  -- soft penalty (ingredient or title words)
  dislikes    text[]      NOT NULL DEFAULT '{}',
  -- preferred cuisines, matched against recipe tags
  cuisines    text[]      NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_nutrition_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "nutrition_prefs: users can view own" ON public.user_nutrition_preferences;
CREATE POLICY "nutrition_prefs: users can view own"
  ON public.user_nutrition_preferences FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "nutrition_prefs: users can insert own" ON public.user_nutrition_preferences;
CREATE POLICY "nutrition_prefs: users can insert own"
  ON public.user_nutrition_preferences FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "nutrition_prefs: users can update own" ON public.user_nutrition_preferences;
CREATE POLICY "nutrition_prefs: users can update own"
  ON public.user_nutrition_preferences FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "nutrition_prefs: users can delete own" ON public.user_nutrition_preferences;
CREATE POLICY "nutrition_prefs: users can delete own"
  ON public.user_nutrition_preferences FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

DROP TRIGGER IF EXISTS user_nutrition_preferences_updated_at ON public.user_nutrition_preferences;
CREATE TRIGGER user_nutrition_preferences_updated_at
  BEFORE UPDATE ON public.user_nutrition_preferences
  FOR EACH ROW EXECUTE PROCEDURE public.set_updated_at();

-- ============================================================
-- Seed recipes (global, generated)
-- ============================================================

-- BEGIN GENERATED SEED (lib/nutrition/seed-recipes.ts)
INSERT INTO public.recipes
  (id, owner_id, title, description, ingredients, steps, macros, day_types, meal_slot, diet_tags, allergens, tags, emoji, source, visibility)
VALUES
  ('5eed0000-0000-4000-8000-000000000001', NULL, 'Banana oat pancakes', 'Light, carb-forward pancakes to eat 2 hours before a session.', '[{"name":"rolled oats","quantity":60,"unit":"g"},{"name":"banana","quantity":1,"unit":null},{"name":"egg","quantity":1,"unit":null},{"name":"milk","quantity":80,"unit":"ml"},{"name":"maple syrup","quantity":1,"unit":"tbsp"}]'::jsonb, '["Blend oats, banana, egg and milk.","Cook small pancakes 2 min per side.","Drizzle with maple syrup."]'::jsonb, '{"kcal":420,"protein_g":16,"carbs_g":70,"fat_g":9}'::jsonb, ARRAY['easy', 'quality', 'strength']::text[], 'pre', ARRAY['vegetarian', 'pescatarian']::text[], ARRAY['gluten', 'egg', 'dairy']::text[], ARRAY['breakfast', 'quick']::text[], '🥞', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000002', NULL, 'Rice cakes with maple and banana', 'Easy on the stomach, fast carbs 60 to 90 minutes before.', '[{"name":"rice cakes","quantity":3,"unit":null},{"name":"banana","quantity":1,"unit":null},{"name":"maple syrup","quantity":1,"unit":"tbsp"},{"name":"pinch of salt","quantity":1,"unit":"pinch"}]'::jsonb, '["Slice the banana over the rice cakes.","Drizzle with maple syrup and add a pinch of salt."]'::jsonb, '{"kcal":300,"protein_g":4,"carbs_g":68,"fat_g":1}'::jsonb, ARRAY['easy', 'quality', 'long']::text[], 'pre', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['quick', 'low-fibre']::text[], '🍌', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000003', NULL, 'Overnight oats with berries', 'Prepare the night before for an early morning session.', '[{"name":"rolled oats","quantity":70,"unit":"g"},{"name":"oat drink","quantity":180,"unit":"ml"},{"name":"mixed berries","quantity":80,"unit":"g"},{"name":"maple syrup","quantity":1,"unit":"tbsp"},{"name":"chia seeds","quantity":1,"unit":"tbsp"}]'::jsonb, '["Stir oats, oat drink and chia in a jar.","Chill overnight.","Top with berries and maple syrup."]'::jsonb, '{"kcal":410,"protein_g":11,"carbs_g":72,"fat_g":8}'::jsonb, ARRAY['easy', 'long', 'strength']::text[], 'pre', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], ARRAY['gluten']::text[], ARRAY['breakfast', 'make-ahead']::text[], '🫐', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000004', NULL, 'Toast with jam and peanut butter', 'Classic pre-run snack with a little protein.', '[{"name":"white bread","quantity":2,"unit":"slices"},{"name":"peanut butter","quantity":1,"unit":"tbsp"},{"name":"strawberry jam","quantity":2,"unit":"tbsp"}]'::jsonb, '["Toast the bread.","Spread peanut butter then jam."]'::jsonb, '{"kcal":380,"protein_g":11,"carbs_g":58,"fat_g":11}'::jsonb, ARRAY['easy', 'quality', 'strength']::text[], 'pre', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], ARRAY['gluten', 'peanut']::text[], ARRAY['quick', 'breakfast']::text[], '🍞', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000005', NULL, 'Greek yogurt, honey and granola', 'Protein and carbs, ready in two minutes.', '[{"name":"Greek yogurt","quantity":200,"unit":"g"},{"name":"granola","quantity":40,"unit":"g"},{"name":"honey","quantity":1,"unit":"tbsp"},{"name":"blueberries","quantity":50,"unit":"g"}]'::jsonb, '["Spoon yogurt into a bowl.","Top with granola, berries and honey."]'::jsonb, '{"kcal":360,"protein_g":22,"carbs_g":52,"fat_g":8}'::jsonb, ARRAY['rest', 'easy', 'strength']::text[], 'pre', ARRAY['vegetarian', 'pescatarian']::text[], ARRAY['dairy', 'gluten']::text[], ARRAY['breakfast', 'quick']::text[], '🍯', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000006', NULL, 'Date and oat energy bites', 'Keep a batch in the fridge for pre-session fuel.', '[{"name":"dates","quantity":100,"unit":"g"},{"name":"rolled oats","quantity":50,"unit":"g"},{"name":"almond butter","quantity":1,"unit":"tbsp"},{"name":"cocoa powder","quantity":1,"unit":"tbsp"}]'::jsonb, '["Blitz dates, oats, almond butter and cocoa.","Roll into 8 balls.","Chill 30 min."]'::jsonb, '{"kcal":320,"protein_g":7,"carbs_g":58,"fat_g":8}'::jsonb, ARRAY['easy', 'quality', 'long']::text[], 'pre', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], ARRAY['gluten', 'nuts']::text[], ARRAY['make-ahead', 'snack']::text[], '🟤', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000007', NULL, 'Bagel with jam', 'High carb and low fat for hard sessions.', '[{"name":"plain bagel","quantity":1,"unit":null},{"name":"jam","quantity":2,"unit":"tbsp"},{"name":"banana","quantity":1,"unit":null}]'::jsonb, '["Toast the bagel.","Spread with jam and eat with the banana."]'::jsonb, '{"kcal":400,"protein_g":11,"carbs_g":86,"fat_g":2}'::jsonb, ARRAY['quality', 'long']::text[], 'pre', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], ARRAY['gluten']::text[], ARRAY['quick', 'low-fibre']::text[], '🥯', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000008', NULL, 'Creamy rice pudding', 'Gentle on the gut, good three hours before a long effort.', '[{"name":"white rice","quantity":70,"unit":"g"},{"name":"milk","quantity":300,"unit":"ml"},{"name":"sugar","quantity":1,"unit":"tbsp"},{"name":"vanilla extract","quantity":1,"unit":"tsp"},{"name":"cinnamon","quantity":1,"unit":"pinch"}]'::jsonb, '["Simmer rice with milk 20 min, stirring.","Sweeten and add vanilla and cinnamon."]'::jsonb, '{"kcal":390,"protein_g":12,"carbs_g":74,"fat_g":5}'::jsonb, ARRAY['long', 'quality']::text[], 'pre', ARRAY['vegetarian', 'pescatarian']::text[], ARRAY['dairy']::text[], ARRAY['comfort', 'low-fibre']::text[], '🍚', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000009', NULL, 'Rice and date bars', 'Portable carbs for rides and long runs.', '[{"name":"sticky rice","quantity":150,"unit":"g"},{"name":"dates","quantity":60,"unit":"g"},{"name":"maple syrup","quantity":1,"unit":"tbsp"},{"name":"sea salt","quantity":1,"unit":"pinch"}]'::jsonb, '["Mash cooked rice with chopped dates, syrup and salt.","Press into a tray, chill and cut into 6 bars."]'::jsonb, '{"kcal":260,"protein_g":3,"carbs_g":60,"fat_g":1}'::jsonb, ARRAY['long']::text[], 'during', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['make-ahead', 'portable']::text[], '🍘', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000010', NULL, 'Banana and salted potato', 'Real food alternative to gels on the bike.', '[{"name":"baby potatoes","quantity":150,"unit":"g"},{"name":"sea salt","quantity":1,"unit":"pinch"},{"name":"banana","quantity":1,"unit":null}]'::jsonb, '["Boil potatoes until tender and toss with salt.","Pack with the banana."]'::jsonb, '{"kcal":240,"protein_g":5,"carbs_g":56,"fat_g":1}'::jsonb, ARRAY['long']::text[], 'during', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['portable', 'cycling']::text[], '🥔', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000011', NULL, 'Maple lemon drink mix', 'Simple carbs and sodium in a bottle.', '[{"name":"water","quantity":500,"unit":"ml"},{"name":"maple syrup","quantity":2,"unit":"tbsp"},{"name":"lemon juice","quantity":1,"unit":"tbsp"},{"name":"sea salt","quantity":1,"unit":"pinch"}]'::jsonb, '["Stir everything until dissolved.","Sip across the hour."]'::jsonb, '{"kcal":140,"protein_g":0,"carbs_g":36,"fat_g":0}'::jsonb, ARRAY['long', 'quality']::text[], 'during', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['drink', 'hydration']::text[], '🍋', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000012', NULL, 'Maple sweet potato bites', 'Sweet and salty, easy to eat on the move.', '[{"name":"sweet potato","quantity":200,"unit":"g"},{"name":"maple syrup","quantity":1,"unit":"tbsp"},{"name":"sea salt","quantity":1,"unit":"pinch"}]'::jsonb, '["Roast cubes 25 min at 200 C.","Toss with maple syrup and salt."]'::jsonb, '{"kcal":230,"protein_g":3,"carbs_g":54,"fat_g":0}'::jsonb, ARRAY['long']::text[], 'during', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['portable', 'make-ahead']::text[], '🍠', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000013', NULL, 'Chocolate banana recovery smoothie', 'The classic 3:1 carb to protein recovery drink.', '[{"name":"milk","quantity":300,"unit":"ml"},{"name":"banana","quantity":1,"unit":null},{"name":"cocoa powder","quantity":1,"unit":"tbsp"},{"name":"Greek yogurt","quantity":100,"unit":"g"},{"name":"honey","quantity":1,"unit":"tbsp"}]'::jsonb, '["Blend everything until smooth."]'::jsonb, '{"kcal":420,"protein_g":24,"carbs_g":66,"fat_g":8}'::jsonb, ARRAY['easy', 'quality', 'long', 'strength']::text[], 'post', ARRAY['vegetarian', 'pescatarian']::text[], ARRAY['dairy']::text[], ARRAY['drink', 'quick']::text[], '🥤', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000014', NULL, 'Tuna rice bowl', 'Fast protein and carbs after hard training.', '[{"name":"cooked rice","quantity":200,"unit":"g"},{"name":"tuna","quantity":100,"unit":"g"},{"name":"cucumber","quantity":0.5,"unit":null},{"name":"soy sauce","quantity":1,"unit":"tbsp"},{"name":"sesame seeds","quantity":1,"unit":"tsp"}]'::jsonb, '["Warm the rice.","Top with tuna and sliced cucumber.","Add soy sauce and sesame."]'::jsonb, '{"kcal":520,"protein_g":38,"carbs_g":72,"fat_g":9}'::jsonb, ARRAY['quality', 'long', 'strength']::text[], 'post', ARRAY['pescatarian']::text[], ARRAY['fish', 'soy', 'sesame']::text[], ARRAY['bowl', 'japanese']::text[], '🍣', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000015', NULL, 'Scrambled eggs on toast', 'Complete protein with quick carbs.', '[{"name":"eggs","quantity":3,"unit":null},{"name":"bread","quantity":2,"unit":"slices"},{"name":"butter","quantity":1,"unit":"tsp"},{"name":"cherry tomatoes","quantity":6,"unit":null}]'::jsonb, '["Scramble eggs gently in butter.","Serve on toast with tomatoes."]'::jsonb, '{"kcal":470,"protein_g":28,"carbs_g":36,"fat_g":22}'::jsonb, ARRAY['easy', 'strength', 'rest']::text[], 'post', ARRAY['vegetarian', 'pescatarian']::text[], ARRAY['egg', 'gluten', 'dairy']::text[], ARRAY['quick', 'breakfast']::text[], '🍳', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000016', NULL, 'Chicken and rice bowl', 'A reliable post-session meal that batches well.', '[{"name":"chicken breast","quantity":150,"unit":"g"},{"name":"cooked rice","quantity":220,"unit":"g"},{"name":"broccoli","quantity":100,"unit":"g"},{"name":"olive oil","quantity":1,"unit":"tsp"},{"name":"lemon","quantity":0.5,"unit":null}]'::jsonb, '["Pan-fry sliced chicken in oil.","Steam the broccoli.","Serve over rice with lemon."]'::jsonb, '{"kcal":610,"protein_g":46,"carbs_g":78,"fat_g":10}'::jsonb, ARRAY['quality', 'long', 'strength']::text[], 'post', '{}'::text[], '{}'::text[], ARRAY['bowl', 'meal-prep']::text[], '🍗', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000017', NULL, 'Tofu scramble wrap', 'Plant protein hit with a quick wrap.', '[{"name":"firm tofu","quantity":150,"unit":"g"},{"name":"tortilla","quantity":1,"unit":null},{"name":"spinach","quantity":40,"unit":"g"},{"name":"turmeric","quantity":0.5,"unit":"tsp"},{"name":"olive oil","quantity":1,"unit":"tsp"}]'::jsonb, '["Crumble tofu into hot oil with turmeric.","Add spinach until wilted.","Roll in the tortilla."]'::jsonb, '{"kcal":440,"protein_g":29,"carbs_g":42,"fat_g":17}'::jsonb, ARRAY['easy', 'strength', 'quality']::text[], 'post', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], ARRAY['soy', 'gluten']::text[], ARRAY['quick', 'wrap']::text[], '🌯', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000018', NULL, 'Cottage cheese and berry bowl', 'Slow-digesting casein, good before bed too.', '[{"name":"cottage cheese","quantity":200,"unit":"g"},{"name":"mixed berries","quantity":100,"unit":"g"},{"name":"honey","quantity":1,"unit":"tsp"},{"name":"rolled oats","quantity":30,"unit":"g"}]'::jsonb, '["Spoon cottage cheese into a bowl.","Top with berries, oats and honey."]'::jsonb, '{"kcal":330,"protein_g":29,"carbs_g":38,"fat_g":7}'::jsonb, ARRAY['rest', 'easy', 'strength']::text[], 'post', ARRAY['vegetarian', 'pescatarian']::text[], ARRAY['dairy', 'gluten']::text[], ARRAY['quick', 'high-protein']::text[], '🍓', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000019', NULL, 'Lentil soup with bread', 'Warm, cheap and rich in iron.', '[{"name":"red lentils","quantity":80,"unit":"g"},{"name":"carrot","quantity":1,"unit":null},{"name":"onion","quantity":0.5,"unit":null},{"name":"vegetable stock","quantity":500,"unit":"ml"},{"name":"bread","quantity":2,"unit":"slices"}]'::jsonb, '["Sweat onion and carrot.","Add lentils and stock, simmer 20 min.","Blend partly and serve with bread."]'::jsonb, '{"kcal":480,"protein_g":24,"carbs_g":84,"fat_g":5}'::jsonb, ARRAY['easy', 'rest', 'strength']::text[], 'post', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], ARRAY['gluten']::text[], ARRAY['soup', 'meal-prep']::text[], '🍲', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000020', NULL, 'Pea protein berry smoothie', 'Dairy-free recovery drink.', '[{"name":"pea protein powder","quantity":30,"unit":"g"},{"name":"banana","quantity":1,"unit":null},{"name":"frozen berries","quantity":100,"unit":"g"},{"name":"oat drink","quantity":300,"unit":"ml"}]'::jsonb, '["Blend until smooth."]'::jsonb, '{"kcal":380,"protein_g":28,"carbs_g":56,"fat_g":5}'::jsonb, ARRAY['easy', 'quality', 'strength']::text[], 'post', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['drink', 'quick']::text[], '🫐', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000021', NULL, 'Chicken tomato pasta', 'Carb loading with lean protein.', '[{"name":"pasta","quantity":100,"unit":"g"},{"name":"chicken breast","quantity":130,"unit":"g"},{"name":"tomato passata","quantity":150,"unit":"ml"},{"name":"garlic","quantity":1,"unit":"clove"},{"name":"olive oil","quantity":1,"unit":"tbsp"},{"name":"basil","quantity":4,"unit":"leaves"}]'::jsonb, '["Cook the pasta.","Pan-fry chicken with garlic.","Add passata, simmer 8 min, toss with pasta and basil."]'::jsonb, '{"kcal":680,"protein_g":48,"carbs_g":92,"fat_g":12}'::jsonb, ARRAY['quality', 'long']::text[], 'main', '{}'::text[], ARRAY['gluten']::text[], ARRAY['pasta', 'italian']::text[], '🍝', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000022', NULL, 'Baked salmon, potatoes and greens', 'Omega-3 and steady carbs for easy and strength days.', '[{"name":"salmon fillet","quantity":150,"unit":"g"},{"name":"potatoes","quantity":250,"unit":"g"},{"name":"green beans","quantity":120,"unit":"g"},{"name":"olive oil","quantity":1,"unit":"tbsp"},{"name":"lemon","quantity":0.5,"unit":null}]'::jsonb, '["Roast potatoes 20 min at 200 C.","Add salmon and beans for 12 min.","Finish with lemon."]'::jsonb, '{"kcal":640,"protein_g":40,"carbs_g":52,"fat_g":28}'::jsonb, ARRAY['easy', 'strength', 'rest']::text[], 'main', ARRAY['pescatarian']::text[], ARRAY['fish']::text[], ARRAY['omega-3', 'one-tray']::text[], '🐟', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000023', NULL, 'Chickpea coconut curry with rice', 'Plant-based and high in carbs.', '[{"name":"chickpeas","quantity":200,"unit":"g"},{"name":"coconut milk","quantity":150,"unit":"ml"},{"name":"rice","quantity":80,"unit":"g"},{"name":"spinach","quantity":60,"unit":"g"},{"name":"curry paste","quantity":1,"unit":"tbsp"},{"name":"onion","quantity":1,"unit":null}]'::jsonb, '["Soften the onion with curry paste.","Add chickpeas and coconut milk, simmer 15 min.","Stir in spinach, serve on rice."]'::jsonb, '{"kcal":720,"protein_g":24,"carbs_g":98,"fat_g":25}'::jsonb, ARRAY['easy', 'quality', 'long']::text[], 'main', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['curry', 'indian', 'one-pot']::text[], '🍛', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000024', NULL, 'Beef and vegetable noodle stir fry', 'Iron and protein for lifting days.', '[{"name":"lean beef strips","quantity":150,"unit":"g"},{"name":"wheat noodles","quantity":100,"unit":"g"},{"name":"bell pepper","quantity":1,"unit":null},{"name":"broccoli","quantity":100,"unit":"g"},{"name":"soy sauce","quantity":2,"unit":"tbsp"},{"name":"ginger","quantity":1,"unit":"tsp"}]'::jsonb, '["Cook the noodles.","Stir-fry beef, then vegetables with ginger.","Toss everything with soy sauce."]'::jsonb, '{"kcal":650,"protein_g":46,"carbs_g":70,"fat_g":20}'::jsonb, ARRAY['strength', 'quality']::text[], 'main', '{}'::text[], ARRAY['gluten', 'soy']::text[], ARRAY['stir-fry', 'asian']::text[], '🥢', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000025', NULL, 'Shrimp quinoa bowl', 'Light and high in protein for rest and easy days.', '[{"name":"shrimp","quantity":150,"unit":"g"},{"name":"quinoa","quantity":70,"unit":"g"},{"name":"avocado","quantity":0.5,"unit":null},{"name":"cherry tomatoes","quantity":8,"unit":null},{"name":"lime","quantity":1,"unit":null}]'::jsonb, '["Cook the quinoa.","Sear the shrimp 2 min per side.","Assemble with avocado, tomatoes and lime."]'::jsonb, '{"kcal":560,"protein_g":40,"carbs_g":54,"fat_g":19}'::jsonb, ARRAY['easy', 'rest', 'strength']::text[], 'main', ARRAY['pescatarian']::text[], ARRAY['shellfish']::text[], ARRAY['bowl', 'light']::text[], '🍤', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000026', NULL, 'Vegetable lasagna', 'A big carb-forward dinner the night before a long day.', '[{"name":"lasagna sheets","quantity":120,"unit":"g"},{"name":"zucchini","quantity":1,"unit":null},{"name":"tomato sauce","quantity":250,"unit":"ml"},{"name":"ricotta","quantity":120,"unit":"g"},{"name":"mozzarella","quantity":60,"unit":"g"}]'::jsonb, '["Layer sheets, vegetables, sauce and ricotta.","Top with mozzarella.","Bake 35 min at 190 C."]'::jsonb, '{"kcal":720,"protein_g":36,"carbs_g":88,"fat_g":25}'::jsonb, ARRAY['long', 'quality']::text[], 'main', ARRAY['vegetarian', 'pescatarian']::text[], ARRAY['gluten', 'dairy', 'egg']::text[], ARRAY['pasta', 'italian', 'batch']::text[], '🧀', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000027', NULL, 'Black bean burrito bowl', 'Fibre-rich and filling.', '[{"name":"black beans","quantity":150,"unit":"g"},{"name":"rice","quantity":80,"unit":"g"},{"name":"corn","quantity":60,"unit":"g"},{"name":"avocado","quantity":0.5,"unit":null},{"name":"salsa","quantity":3,"unit":"tbsp"},{"name":"lime","quantity":0.5,"unit":null}]'::jsonb, '["Cook the rice.","Warm beans and corn with spices.","Assemble with avocado, salsa and lime."]'::jsonb, '{"kcal":680,"protein_g":24,"carbs_g":105,"fat_g":18}'::jsonb, ARRAY['easy', 'quality', 'strength']::text[], 'main', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['bowl', 'mexican']::text[], '🫘', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000028', NULL, 'Turkey chili with rice', 'High protein, freezes well.', '[{"name":"ground turkey","quantity":150,"unit":"g"},{"name":"kidney beans","quantity":120,"unit":"g"},{"name":"chopped tomatoes","quantity":200,"unit":"g"},{"name":"rice","quantity":80,"unit":"g"},{"name":"chili powder","quantity":1,"unit":"tsp"},{"name":"onion","quantity":1,"unit":null}]'::jsonb, '["Brown the turkey with onion.","Add beans, tomatoes and spices, simmer 25 min.","Serve over rice."]'::jsonb, '{"kcal":700,"protein_g":52,"carbs_g":92,"fat_g":14}'::jsonb, ARRAY['strength', 'long']::text[], 'main', '{}'::text[], '{}'::text[], ARRAY['one-pot', 'meal-prep']::text[], '🌶️', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000029', NULL, 'Tofu miso ramen', 'Comforting and quick.', '[{"name":"ramen noodles","quantity":100,"unit":"g"},{"name":"firm tofu","quantity":120,"unit":"g"},{"name":"miso paste","quantity":1.5,"unit":"tbsp"},{"name":"bok choy","quantity":100,"unit":"g"},{"name":"sesame oil","quantity":1,"unit":"tsp"},{"name":"vegetable stock","quantity":500,"unit":"ml"}]'::jsonb, '["Heat stock and whisk in miso.","Cook noodles and bok choy.","Serve with tofu and sesame oil."]'::jsonb, '{"kcal":560,"protein_g":28,"carbs_g":78,"fat_g":15}'::jsonb, ARRAY['easy', 'quality', 'rest']::text[], 'main', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], ARRAY['gluten', 'soy', 'sesame']::text[], ARRAY['soup', 'japanese']::text[], '🍜', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000030', NULL, 'Veggie omelette with roast potatoes', 'Simple rest-day brunch.', '[{"name":"eggs","quantity":3,"unit":null},{"name":"potatoes","quantity":200,"unit":"g"},{"name":"bell pepper","quantity":0.5,"unit":null},{"name":"feta","quantity":30,"unit":"g"},{"name":"olive oil","quantity":1,"unit":"tbsp"}]'::jsonb, '["Roast diced potatoes 25 min.","Cook vegetables and eggs into an omelette.","Top with feta."]'::jsonb, '{"kcal":600,"protein_g":33,"carbs_g":48,"fat_g":29}'::jsonb, ARRAY['rest', 'easy', 'strength']::text[], 'main', ARRAY['vegetarian', 'pescatarian']::text[], ARRAY['egg', 'dairy']::text[], ARRAY['one-pan', 'brunch']::text[], '🥚', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000031', NULL, 'Steak with sweet potato and greens', 'The big post-lifting dinner.', '[{"name":"sirloin steak","quantity":180,"unit":"g"},{"name":"sweet potato","quantity":250,"unit":"g"},{"name":"asparagus","quantity":120,"unit":"g"},{"name":"olive oil","quantity":1,"unit":"tbsp"}]'::jsonb, '["Roast sweet potato wedges 25 min.","Sear the steak 3 min per side and rest.","Grill asparagus and serve."]'::jsonb, '{"kcal":690,"protein_g":55,"carbs_g":55,"fat_g":28}'::jsonb, ARRAY['strength']::text[], 'main', '{}'::text[], '{}'::text[], ARRAY['high-protein', 'iron']::text[], '🥩', 'seed', 'global'),
  ('5eed0000-0000-4000-8000-000000000032', NULL, 'White bean and zucchini soup', 'Light rest day meal.', '[{"name":"white beans","quantity":200,"unit":"g"},{"name":"zucchini","quantity":2,"unit":null},{"name":"vegetable stock","quantity":600,"unit":"ml"},{"name":"garlic","quantity":2,"unit":"cloves"},{"name":"olive oil","quantity":1,"unit":"tbsp"}]'::jsonb, '["Sweat garlic and zucchini.","Add beans and stock, simmer 15 min.","Blend half for a creamy texture."]'::jsonb, '{"kcal":380,"protein_g":19,"carbs_g":52,"fat_g":10}'::jsonb, ARRAY['rest']::text[], 'main', ARRAY['vegan', 'vegetarian', 'pescatarian']::text[], '{}'::text[], ARRAY['soup', 'light']::text[], '🥣', 'seed', 'global')
ON CONFLICT (id) DO NOTHING;
-- END GENERATED SEED
