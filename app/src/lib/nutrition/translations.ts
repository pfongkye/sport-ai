import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Recipe, RecipeTranslation } from '@/types/database'

type Client = SupabaseClient<Database>

/** Same format as the recipes.base_locale CHECK: `fr`, `en`, `pt-BR`. */
export const LOCALE_FORMAT = /^[a-z]{2}(-[A-Z]{2})?$/

export type { RecipeTranslation }

/** NUTRITION_TRANSLATIONS_DISABLED=1 turns translation off (used by e2e so no provider is ever called). */
export function translationsDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.NUTRITION_TRANSLATIONS_DISABLED === '1' || env.NUTRITION_TRANSLATIONS_DISABLED === 'true'
}

/** English unit text to its French form (only units that differ). */
export const FR_UNITS: Record<string, string> = {
  tbsp: 'c. à s.',
  tsp: 'c. à c.',
  slices: 'tranches',
  pinch: 'pincée',
  clove: 'gousse',
  cloves: 'gousses',
  leaves: 'feuilles',
}

/** Unit text as displayed in `locale`. Units already in the locale (or unknown ones) pass through. */
export function displayUnit(unit: string | null, locale: string): string | null {
  if (!unit) return unit
  return locale === 'fr' ? (FR_UNITS[unit] ?? unit) : unit
}

/**
 * NUTRITION_TRANSLATIONS_DISABLED=jobs is the e2e mode: the background job never runs (no model
 * call, no claim), but missing translations are still reported as pending so the UI state can be
 * tested with the polling route mocked.
 */
export function translationJobsDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return translationsDisabled(env) || env.NUTRITION_TRANSLATIONS_DISABLED === 'jobs'
}

/** The fields of a recipe that are shown as text. Everything else is language-neutral. */
export type TranslatableRecipe = Pick<
  Recipe,
  'id' | 'title' | 'description' | 'ingredients' | 'steps'
> & { base_locale?: string | null }

/**
 * Schema for what the model returns for ONE source recipe. Counts are pinned to the source, so
 * a translation that drops or adds an ingredient or a step is rejected instead of misaligning
 * quantities with names.
 */
export function translationOutputSchema(source: Pick<Recipe, 'description' | 'ingredients' | 'steps'>) {
  return z.object({
    title: z.string().trim().min(1).max(160),
    description: source.description
      ? z.string().trim().min(1).max(600)
      : z.string().trim().max(600).nullable(),
    ingredients: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(120),
          unit: z.string().trim().min(1).max(30).nullable(),
        })
      )
      .length(source.ingredients.length),
    steps: z.array(z.string().trim().min(1).max(600)).length(source.steps.length),
  })
}
export type TranslationOutput = z.infer<ReturnType<typeof translationOutputSchema>>

/**
 * Overlays the translated text on a recipe. Macros, tags, allergens, diet tags, day types,
 * quantities, emoji and ids are never touched (ranking and allergen exclusion rely on them).
 * A translation whose counts do not match the recipe is ignored.
 */
export function applyTranslation<T extends TranslatableRecipe>(
  recipe: T,
  tr: Pick<RecipeTranslation, 'title' | 'description' | 'ingredients' | 'steps'>
): T {
  if (tr.ingredients.length !== recipe.ingredients.length || tr.steps.length !== recipe.steps.length) {
    return recipe
  }
  return {
    ...recipe,
    title: tr.title,
    description: tr.description ?? recipe.description,
    ingredients: recipe.ingredients.map((ing, i) => ({
      ...ing,
      name: tr.ingredients[i].name,
      unit: ing.unit === null ? null : (tr.ingredients[i].unit ?? ing.unit),
    })),
    steps: tr.steps,
  }
}

/** Translations of these recipes in `locale` (RLS client: only for recipes the user can see). */
export async function loadTranslations(
  supabase: Client,
  recipeIds: string[],
  locale: string
): Promise<Map<string, RecipeTranslation>> {
  const out = new Map<string, RecipeTranslation>()
  if (recipeIds.length === 0) return out
  const { data, error } = await supabase
    .from('recipe_translations')
    .select('recipe_id, locale, title, description, ingredients, steps, source')
    .eq('locale', locale)
    .in('recipe_id', recipeIds)
  if (error) {
    console.error('[nutrition/translations] lookup failed:', error.message)
    return out
  }
  for (const row of (data ?? []) as RecipeTranslation[]) out.set(row.recipe_id, row)
  return out
}

export interface LocalizedRecipes<T> {
  recipes: T[]
  /** Ids with no translation in `locale` yet (they stay in their base language). */
  missing: string[]
}

/**
 * Returns the recipes in `locale`, in the same order. A recipe already written in `locale`
 * (base_locale, default 'en') is returned as is and is never missing.
 */
export async function localizeRecipes<T extends TranslatableRecipe>(
  supabase: Client,
  recipes: T[],
  locale: string,
  preloaded?: Map<string, RecipeTranslation>
): Promise<LocalizedRecipes<T>> {
  const needed = recipes.filter((r) => (r.base_locale ?? 'en') !== locale)
  if (needed.length === 0) return { recipes, missing: [] }
  const found =
    preloaded ??
    (await loadTranslations(
      supabase,
      needed.map((r) => r.id),
      locale
    ))
  const missing: string[] = []
  const out = recipes.map((r) => {
    if ((r.base_locale ?? 'en') === locale) return r
    const tr = found.get(r.id)
    if (!tr || tr.ingredients.length !== r.ingredients.length || tr.steps.length !== r.steps.length) {
      missing.push(r.id)
      return r
    }
    return applyTranslation(r, tr)
  })
  return { recipes: out, missing }
}
