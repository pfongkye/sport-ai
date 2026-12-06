import { SEED_RECIPES } from './seed-recipes'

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
