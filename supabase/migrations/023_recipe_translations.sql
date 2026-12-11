-- ============================================================
-- Nutrition i18n: recipes stored per language, translated once and reused
--
-- Applied manually, NOT auto-run. From the repo root:
--   docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/migrations/023_recipe_translations.sql
-- Also applied by deploy/gcp/migrate.sh (inside one transaction, so this file
-- has no transaction control of its own).
-- Safe to re-run: the column, tables and indexes use IF NOT EXISTS, policies
-- are dropped and recreated, the French seed rows use ON CONFLICT DO NOTHING.
--
-- recipes keeps the canonical text in recipes.base_locale (default 'en').
-- recipe_translations holds the same recipe in other languages: title,
-- description, ingredient names and unit text (aligned by index with
-- recipes.ingredients, quantities stay on recipes) and steps. Rows are written
-- by the service role only (seed below, or the background AI translation).
-- Users read a translation when they can read its recipe.
--
-- The French block at the bottom is GENERATED from
-- app/src/lib/nutrition/seed-recipes-fr.ts; do not edit it by hand (a vitest
-- test fails when they drift). Regenerate with:
--   UPDATE_SEED_SQL=1 npx vitest run src/lib/nutrition/seed-sql.test.ts
-- ============================================================

-- No fixed list of languages: a new locale needs no schema change.
ALTER TABLE public.recipes
  ADD COLUMN IF NOT EXISTS base_locale text NOT NULL DEFAULT 'en'
  CONSTRAINT recipes_base_locale_format CHECK (base_locale ~ '^[a-z]{2}(-[A-Z]{2})?$');

CREATE TABLE IF NOT EXISTS public.recipe_translations (
  recipe_id    uuid        NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  locale       text        NOT NULL CHECK (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  title        text        NOT NULL,
  description  text,
  -- [{name, unit}] in the same order as recipes.ingredients
  ingredients  jsonb       NOT NULL,
  -- ["step 1", "step 2"], same count as recipes.steps
  steps        jsonb       NOT NULL,
  source       text        NOT NULL DEFAULT 'ai'
                           CHECK (source IN ('seed', 'ai', 'user')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (recipe_id, locale)
);

ALTER TABLE public.recipe_translations ENABLE ROW LEVEL SECURITY;

-- The subquery runs under the recipes policies, so a translation is visible
-- exactly when its recipe is. No insert/update/delete policy: service role only.
DROP POLICY IF EXISTS "recipe_translations: users can view visible" ON public.recipe_translations;
CREATE POLICY "recipe_translations: users can view visible"
  ON public.recipe_translations FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.recipes r WHERE r.id = recipe_translations.recipe_id));

-- ============================================================
-- Translation log: the per-user daily cap and the once-per-recipe-and-language guard
-- ============================================================

CREATE TABLE IF NOT EXISTS public.recipe_translation_jobs (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  -- the user whose request (and key) triggered the translation
  user_id     uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipe_id   uuid        NOT NULL REFERENCES public.recipes(id) ON DELETE CASCADE,
  locale      text        NOT NULL CHECK (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  status      text        NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'done', 'failed')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Counts a user's attempts for the day.
CREATE INDEX IF NOT EXISTS recipe_translation_jobs_user_day
  ON public.recipe_translation_jobs (user_id, created_at DESC);
-- At most one live or finished job per recipe and language, so concurrent requests
-- cannot translate (and pay for) the same recipe twice. Failed rows do not count.
CREATE UNIQUE INDEX IF NOT EXISTS recipe_translation_jobs_once
  ON public.recipe_translation_jobs (recipe_id, locale)
  WHERE status IN ('pending', 'done');

-- RLS on with no user policy: only the service role reads and writes the log.
ALTER TABLE public.recipe_translation_jobs ENABLE ROW LEVEL SECURITY;

-- ============================================================
-- French seed content
-- ============================================================

-- BEGIN GENERATED SEED TRANSLATIONS (lib/nutrition/seed-recipes-fr.ts)
INSERT INTO public.recipe_translations
  (recipe_id, locale, title, description, ingredients, steps, source)
VALUES
  ('5eed0000-0000-4000-8000-000000000001', 'fr', 'Pancakes banane avoine', 'Pancakes légers et riches en glucides, à manger 2 heures avant une séance.', '[{"name":"flocons d''avoine","unit":"g"},{"name":"banane","unit":null},{"name":"œuf","unit":null},{"name":"lait","unit":"ml"},{"name":"sirop d''érable","unit":"c. à s."}]'::jsonb, '["Mixer l''avoine, la banane, l''œuf et le lait.","Cuire de petits pancakes 2 min de chaque côté.","Napper de sirop d''érable."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000002', 'fr', 'Galettes de riz, érable et banane', 'Faciles à digérer, des glucides rapides 60 à 90 minutes avant.', '[{"name":"galettes de riz","unit":null},{"name":"banane","unit":null},{"name":"sirop d''érable","unit":"c. à s."},{"name":"sel","unit":"pincée"}]'::jsonb, '["Couper la banane en rondelles sur les galettes de riz.","Napper de sirop d''érable et ajouter une pincée de sel."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000003', 'fr', 'Overnight oats aux fruits rouges', 'À préparer la veille pour une séance tôt le matin.', '[{"name":"flocons d''avoine","unit":"g"},{"name":"boisson à l''avoine","unit":"ml"},{"name":"fruits rouges","unit":"g"},{"name":"sirop d''érable","unit":"c. à s."},{"name":"graines de chia","unit":"c. à s."}]'::jsonb, '["Mélanger l''avoine, la boisson à l''avoine et le chia dans un bocal.","Réfrigérer toute la nuit.","Garnir de fruits rouges et de sirop d''érable."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000004', 'fr', 'Tartines confiture et beurre de cacahuète', 'Le classique avant une sortie running, avec un peu de protéines.', '[{"name":"pain blanc","unit":"tranches"},{"name":"beurre de cacahuète","unit":"c. à s."},{"name":"confiture de fraises","unit":"c. à s."}]'::jsonb, '["Faire griller le pain.","Tartiner de beurre de cacahuète puis de confiture."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000005', 'fr', 'Yaourt grec, miel et granola', 'Protéines et glucides, prêt en deux minutes.', '[{"name":"yaourt grec","unit":"g"},{"name":"granola","unit":"g"},{"name":"miel","unit":"c. à s."},{"name":"myrtilles","unit":"g"}]'::jsonb, '["Verser le yaourt dans un bol.","Garnir de granola, de myrtilles et de miel."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000006', 'fr', 'Bouchées énergie dattes et avoine', 'Gardez-en une réserve au frais pour vos séances.', '[{"name":"dattes","unit":"g"},{"name":"flocons d''avoine","unit":"g"},{"name":"purée d''amande","unit":"c. à s."},{"name":"cacao en poudre","unit":"c. à s."}]'::jsonb, '["Mixer les dattes, l''avoine, la purée d''amande et le cacao.","Former 8 boulettes.","Réfrigérer 30 min."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000007', 'fr', 'Bagel à la confiture', 'Riche en glucides et pauvre en lipides pour les séances intenses.', '[{"name":"bagel nature","unit":null},{"name":"confiture","unit":"c. à s."},{"name":"banane","unit":null}]'::jsonb, '["Faire griller le bagel.","Tartiner de confiture et manger avec la banane."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000008', 'fr', 'Riz au lait crémeux', 'Doux pour l''estomac, idéal trois heures avant un long effort.', '[{"name":"riz blanc","unit":"g"},{"name":"lait","unit":"ml"},{"name":"sucre","unit":"c. à s."},{"name":"extrait de vanille","unit":"c. à c."},{"name":"cannelle","unit":"pincée"}]'::jsonb, '["Laisser mijoter le riz dans le lait 20 min en remuant.","Sucrer et ajouter la vanille et la cannelle."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000009', 'fr', 'Barres riz et dattes', 'Des glucides faciles à emporter pour les sorties vélo et les longues courses.', '[{"name":"riz gluant","unit":"g"},{"name":"dattes","unit":"g"},{"name":"sirop d''érable","unit":"c. à s."},{"name":"sel marin","unit":"pincée"}]'::jsonb, '["Écraser le riz cuit avec les dattes hachées, le sirop et le sel.","Tasser dans un moule, réfrigérer et couper en 6 barres."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000010', 'fr', 'Banane et pommes de terre salées', 'Une alternative aux gels, avec de vrais aliments, sur le vélo.', '[{"name":"pommes de terre grenaille","unit":"g"},{"name":"sel marin","unit":"pincée"},{"name":"banane","unit":null}]'::jsonb, '["Cuire les pommes de terre à l''eau jusqu''à ce qu''elles soient tendres et les saler.","Emporter avec la banane."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000011', 'fr', 'Boisson érable et citron', 'Glucides simples et sodium dans une gourde.', '[{"name":"eau","unit":"ml"},{"name":"sirop d''érable","unit":"c. à s."},{"name":"jus de citron","unit":"c. à s."},{"name":"sel marin","unit":"pincée"}]'::jsonb, '["Remuer jusqu''à dissolution complète.","Boire par petites gorgées pendant l''heure."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000012', 'fr', 'Bouchées de patate douce à l''érable', 'Sucrées et salées, faciles à manger en mouvement.', '[{"name":"patate douce","unit":"g"},{"name":"sirop d''érable","unit":"c. à s."},{"name":"sel marin","unit":"pincée"}]'::jsonb, '["Rôtir les dés 25 min à 200 °C.","Mélanger avec le sirop d''érable et le sel."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000013', 'fr', 'Smoothie de récupération chocolat banane', 'La boisson de récupération classique, avec 3 parts de glucides pour 1 de protéines.', '[{"name":"lait","unit":"ml"},{"name":"banane","unit":null},{"name":"cacao en poudre","unit":"c. à s."},{"name":"yaourt grec","unit":"g"},{"name":"miel","unit":"c. à s."}]'::jsonb, '["Tout mixer jusqu''à obtenir une texture lisse."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000014', 'fr', 'Bol de riz au thon', 'Protéines et glucides rapides après un entraînement intense.', '[{"name":"riz cuit","unit":"g"},{"name":"thon","unit":"g"},{"name":"concombre","unit":null},{"name":"sauce soja","unit":"c. à s."},{"name":"graines de sésame","unit":"c. à c."}]'::jsonb, '["Réchauffer le riz.","Garnir de thon et de concombre en rondelles.","Ajouter la sauce soja et le sésame."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000015', 'fr', 'Œufs brouillés sur toast', 'Des protéines complètes avec des glucides rapides.', '[{"name":"œufs","unit":null},{"name":"pain","unit":"tranches"},{"name":"beurre","unit":"c. à c."},{"name":"tomates cerises","unit":null}]'::jsonb, '["Brouiller doucement les œufs dans le beurre.","Servir sur les toasts avec les tomates."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000016', 'fr', 'Bol poulet et riz', 'Un repas de récupération fiable, facile à préparer en lots.', '[{"name":"blanc de poulet","unit":"g"},{"name":"riz cuit","unit":"g"},{"name":"brocoli","unit":"g"},{"name":"huile d''olive","unit":"c. à c."},{"name":"citron","unit":null}]'::jsonb, '["Faire revenir le poulet émincé dans l''huile.","Cuire le brocoli à la vapeur.","Servir sur le riz avec le citron."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000017', 'fr', 'Wrap au tofu brouillé', 'Un apport en protéines végétales dans un wrap rapide.', '[{"name":"tofu ferme","unit":"g"},{"name":"tortilla","unit":null},{"name":"épinards","unit":"g"},{"name":"curcuma","unit":"c. à c."},{"name":"huile d''olive","unit":"c. à c."}]'::jsonb, '["Émietter le tofu dans l''huile chaude avec le curcuma.","Ajouter les épinards jusqu''à ce qu''ils tombent.","Rouler dans la tortilla."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000018', 'fr', 'Bol fromage blanc et fruits rouges', 'Caséine à digestion lente, idéal aussi avant le coucher.', '[{"name":"fromage blanc","unit":"g"},{"name":"fruits rouges","unit":"g"},{"name":"miel","unit":"c. à c."},{"name":"flocons d''avoine","unit":"g"}]'::jsonb, '["Verser le fromage blanc dans un bol.","Garnir de fruits rouges, d''avoine et de miel."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000019', 'fr', 'Soupe de lentilles et pain', 'Chaude, économique et riche en fer.', '[{"name":"lentilles corail","unit":"g"},{"name":"carotte","unit":null},{"name":"oignon","unit":null},{"name":"bouillon de légumes","unit":"ml"},{"name":"pain","unit":"tranches"}]'::jsonb, '["Faire suer l''oignon et la carotte.","Ajouter les lentilles et le bouillon, laisser mijoter 20 min.","Mixer en partie et servir avec le pain."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000020', 'fr', 'Smoothie protéiné aux fruits rouges', 'Une boisson de récupération sans produits laitiers.', '[{"name":"protéines de pois en poudre","unit":"g"},{"name":"banane","unit":null},{"name":"fruits rouges surgelés","unit":"g"},{"name":"boisson à l''avoine","unit":"ml"}]'::jsonb, '["Mixer jusqu''à obtenir une texture lisse."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000021', 'fr', 'Pâtes au poulet et à la tomate', 'Charge en glucides avec des protéines maigres.', '[{"name":"pâtes","unit":"g"},{"name":"blanc de poulet","unit":"g"},{"name":"coulis de tomate","unit":"ml"},{"name":"ail","unit":"gousse"},{"name":"huile d''olive","unit":"c. à s."},{"name":"basilic","unit":"feuilles"}]'::jsonb, '["Cuire les pâtes.","Faire revenir le poulet avec l''ail.","Ajouter le coulis, laisser mijoter 8 min, mélanger avec les pâtes et le basilic."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000022', 'fr', 'Saumon au four, pommes de terre et légumes verts', 'Oméga-3 et glucides réguliers pour les jours faciles et de musculation.', '[{"name":"filet de saumon","unit":"g"},{"name":"pommes de terre","unit":"g"},{"name":"haricots verts","unit":"g"},{"name":"huile d''olive","unit":"c. à s."},{"name":"citron","unit":null}]'::jsonb, '["Rôtir les pommes de terre 20 min à 200 °C.","Ajouter le saumon et les haricots pour 12 min.","Terminer avec le citron."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000023', 'fr', 'Curry de pois chiches au lait de coco et riz', 'Végétal et riche en glucides.', '[{"name":"pois chiches","unit":"g"},{"name":"lait de coco","unit":"ml"},{"name":"riz","unit":"g"},{"name":"épinards","unit":"g"},{"name":"pâte de curry","unit":"c. à s."},{"name":"oignon","unit":null}]'::jsonb, '["Faire fondre l''oignon avec la pâte de curry.","Ajouter les pois chiches et le lait de coco, laisser mijoter 15 min.","Incorporer les épinards et servir sur le riz."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000024', 'fr', 'Nouilles sautées au bœuf et aux légumes', 'Fer et protéines pour les jours de musculation.', '[{"name":"lamelles de bœuf maigre","unit":"g"},{"name":"nouilles de blé","unit":"g"},{"name":"poivron","unit":null},{"name":"brocoli","unit":"g"},{"name":"sauce soja","unit":"c. à s."},{"name":"gingembre","unit":"c. à c."}]'::jsonb, '["Cuire les nouilles.","Faire sauter le bœuf, puis les légumes avec le gingembre.","Tout mélanger avec la sauce soja."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000025', 'fr', 'Bol de quinoa aux crevettes', 'Léger et riche en protéines pour les jours de repos et les jours faciles.', '[{"name":"crevettes","unit":"g"},{"name":"quinoa","unit":"g"},{"name":"avocat","unit":null},{"name":"tomates cerises","unit":null},{"name":"citron vert","unit":null}]'::jsonb, '["Cuire le quinoa.","Saisir les crevettes 2 min de chaque côté.","Assembler avec l''avocat, les tomates et le citron vert."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000026', 'fr', 'Lasagnes aux légumes', 'Un grand dîner riche en glucides la veille d''une longue journée.', '[{"name":"feuilles de lasagne","unit":"g"},{"name":"courgette","unit":null},{"name":"sauce tomate","unit":"ml"},{"name":"ricotta","unit":"g"},{"name":"mozzarella","unit":"g"}]'::jsonb, '["Alterner feuilles, légumes, sauce et ricotta.","Couvrir de mozzarella.","Cuire 35 min à 190 °C."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000027', 'fr', 'Bol burrito aux haricots noirs', 'Riche en fibres et rassasiant.', '[{"name":"haricots noirs","unit":"g"},{"name":"riz","unit":"g"},{"name":"maïs","unit":"g"},{"name":"avocat","unit":null},{"name":"salsa","unit":"c. à s."},{"name":"citron vert","unit":null}]'::jsonb, '["Cuire le riz.","Réchauffer les haricots et le maïs avec des épices.","Assembler avec l''avocat, la salsa et le citron vert."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000028', 'fr', 'Chili à la dinde et riz', 'Riche en protéines, se congèle bien.', '[{"name":"dinde hachée","unit":"g"},{"name":"haricots rouges","unit":"g"},{"name":"tomates concassées","unit":"g"},{"name":"riz","unit":"g"},{"name":"piment en poudre","unit":"c. à c."},{"name":"oignon","unit":null}]'::jsonb, '["Faire dorer la dinde avec l''oignon.","Ajouter les haricots, les tomates et les épices, laisser mijoter 25 min.","Servir sur le riz."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000029', 'fr', 'Ramen au tofu et au miso', 'Réconfortant et rapide.', '[{"name":"nouilles ramen","unit":"g"},{"name":"tofu ferme","unit":"g"},{"name":"pâte de miso","unit":"c. à s."},{"name":"pak-choï","unit":"g"},{"name":"huile de sésame","unit":"c. à c."},{"name":"bouillon de légumes","unit":"ml"}]'::jsonb, '["Chauffer le bouillon et y délayer le miso.","Cuire les nouilles et le pak-choï.","Servir avec le tofu et l''huile de sésame."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000030', 'fr', 'Omelette aux légumes et pommes de terre rôties', 'Un brunch simple pour les jours de repos.', '[{"name":"œufs","unit":null},{"name":"pommes de terre","unit":"g"},{"name":"poivron","unit":null},{"name":"feta","unit":"g"},{"name":"huile d''olive","unit":"c. à s."}]'::jsonb, '["Rôtir les pommes de terre en dés 25 min.","Cuire les légumes et les œufs en omelette.","Garnir de feta."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000031', 'fr', 'Steak, patate douce et légumes verts', 'Le grand dîner après la musculation.', '[{"name":"steak d''aloyau","unit":"g"},{"name":"patate douce","unit":"g"},{"name":"asperges","unit":"g"},{"name":"huile d''olive","unit":"c. à s."}]'::jsonb, '["Rôtir les quartiers de patate douce 25 min.","Saisir le steak 3 min de chaque côté et le laisser reposer.","Griller les asperges et servir."]'::jsonb, 'seed'),
  ('5eed0000-0000-4000-8000-000000000032', 'fr', 'Soupe de haricots blancs et courgettes', 'Un repas léger pour les jours de repos.', '[{"name":"haricots blancs","unit":"g"},{"name":"courgettes","unit":null},{"name":"bouillon de légumes","unit":"ml"},{"name":"ail","unit":"gousses"},{"name":"huile d''olive","unit":"c. à s."}]'::jsonb, '["Faire suer l''ail et les courgettes.","Ajouter les haricots et le bouillon, laisser mijoter 15 min.","Mixer la moitié pour une texture onctueuse."]'::jsonb, 'seed')
ON CONFLICT (recipe_id, locale) DO NOTHING;
-- END GENERATED SEED TRANSLATIONS
