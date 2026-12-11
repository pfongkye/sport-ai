import { SEED_RECIPES } from './seed-recipes'
import { SEED_TRANSLATIONS_FR } from './seed-recipes-fr'

const q = (s: string) => `'${s.replace(/'/g, "''")}'`
const arr = (a: string[]) => (a.length ? `ARRAY[${a.map(q).join(', ')}]::text[]` : `'{}'::text[]`)
const json = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`

export const SEED_SQL_BEGIN = '-- BEGIN GENERATED SEED (lib/nutrition/seed-recipes.ts)'
export const SEED_SQL_END = '-- END GENERATED SEED'

/** SQL for the global seed recipes. Fixed ids + ON CONFLICT DO NOTHING keeps it re-runnable. */
export function seedRecipesSql(): string {
  const rows = SEED_RECIPES.map(
    (r) =>
      `  (${q(r.id)}, NULL, ${q(r.title)}, ${r.description ? q(r.description) : 'NULL'}, ${json(r.ingredients)}, ${json(r.steps)}, ${json(r.macros)}, ${arr(r.day_types)}, ${q(r.meal_slot)}, ${arr(r.diet_tags)}, ${arr(r.allergens)}, ${arr(r.tags)}, ${r.emoji ? q(r.emoji) : 'NULL'}, 'seed', 'global')`
  ).join(',\n')
  return `${SEED_SQL_BEGIN}
INSERT INTO public.recipes
  (id, owner_id, title, description, ingredients, steps, macros, day_types, meal_slot, diet_tags, allergens, tags, emoji, source, visibility)
VALUES
${rows}
ON CONFLICT (id) DO NOTHING;
${SEED_SQL_END}`
}

export const TRANSLATIONS_SQL_BEGIN = '-- BEGIN GENERATED SEED TRANSLATIONS (lib/nutrition/seed-recipes-fr.ts)'
export const TRANSLATIONS_SQL_END = '-- END GENERATED SEED TRANSLATIONS'

/** SQL for the seed translations. ON CONFLICT DO NOTHING keeps it re-runnable and keeps later edits. */
export function seedTranslationsSql(): string {
  const rows = SEED_TRANSLATIONS_FR.map(
    (t) =>
      `  (${q(t.recipeId)}, ${q(t.locale)}, ${q(t.title)}, ${q(t.description)}, ${json(t.ingredients)}, ${json(t.steps)}, 'seed')`
  ).join(',\n')
  return `${TRANSLATIONS_SQL_BEGIN}
INSERT INTO public.recipe_translations
  (recipe_id, locale, title, description, ingredients, steps, source)
VALUES
${rows}
ON CONFLICT (recipe_id, locale) DO NOTHING;
${TRANSLATIONS_SQL_END}`
}
