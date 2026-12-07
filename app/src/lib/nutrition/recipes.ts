import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Recipe } from '@/types/database'
import { resolveAllergens } from './allergens'
import { macrosSchema } from './cards'
import { LOCALE_FORMAT } from './translations'
import { DAY_TYPES, DIETS, MEAL_SLOTS } from './types'

type Client = SupabaseClient<Database>

const ingredientSchema = z.object({
  name: z.string().trim().min(1).max(80),
  quantity: z.number().nullable().default(null),
  unit: z.string().max(20).nullable().default(null),
})

/** What a user or the AI may submit when creating a recipe. `allergens` is checked by `resolveAllergens`. */
export const newRecipeSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().max(400).nullish(),
  ingredients: z.array(ingredientSchema).min(1).max(40),
  steps: z.array(z.string().min(1).max(400)).min(1).max(30),
  macros: macrosSchema,
  day_types: z.array(z.enum(DAY_TYPES as [string, ...string[]])).default([]),
  meal_slot: z.enum(MEAL_SLOTS as unknown as [string, ...string[]]),
  diet_tags: z.array(z.enum(DIETS as unknown as [string, ...string[]])).default([]),
  tags: z.array(z.string().max(30)).max(20).default([]),
  emoji: z.string().max(8).nullish(),
  allergens: z.array(z.string()).optional(),
})

export type CreateRecipeResult = { ok: true; recipe: Recipe } | { ok: false; error: string }

/**
 * The only way user- or AI-created recipes enter the table. Allergen tags are required (or
 * derived from the ingredients), because allergen exclusion in ranking relies on them.
 * Always private; global recipes come from the seed only. `baseLocale` marks the language of the
 * text so other languages get translations (recipe_translations) instead of the original.
 */
export async function createRecipe(
  supabase: Client,
  userId: string,
  input: unknown,
  source: 'user' | 'ai',
  /** Language the recipe text is written in (the author's locale). Default 'en'. */
  baseLocale?: string
): Promise<CreateRecipeResult> {
  const parsed = newRecipeSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
  }
  const { allergens: declared, ...rest } = parsed.data
  const allergens = resolveAllergens(declared, rest.ingredients)
  if (!allergens.ok) return allergens
  const row = {
    ...rest,
    description: rest.description ?? null,
    emoji: rest.emoji ?? null,
    allergens: allergens.allergens,
    owner_id: userId,
    source,
    base_locale: baseLocale && LOCALE_FORMAT.test(baseLocale) ? baseLocale : 'en',
    visibility: 'private' as const,
  }
  const { data, error } = await supabase.from('recipes').insert(row).select('*').single()
  if (error) return { ok: false, error: error.message }
  return { ok: true, recipe: data as Recipe }
}
