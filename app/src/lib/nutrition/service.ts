import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Recipe } from '@/types/database'
import { getAthleteToday } from '@/lib/plan/session-guard'
import { addDays } from '@/lib/plan/dates'
import {
  likedRecipeIds,
  plannedSessionsForDate,
  recentSuggestions,
  recipeCandidates,
  recipeLikeCounts,
  suggestionSignals,
  userNutritionPreferences,
  userWeightKg,
} from '@/lib/ai/data/nutrition'
import { classifyDayType, dailyTargets, slotTargets, type SlotTarget } from './day-type'
import { pickRecommendations, rankRecipes } from './ranking'
import { toCard, whyLine, type RecipeCard } from './cards'
import {
  ALLERGENS,
  DIETS,
  type DietaryPreferences,
  type NutritionDayType,
  type RecipeMacros,
  type RecipeMealSlot,
} from './types'

type Client = SupabaseClient<Database>

const HISTORY_DAYS = 30

export interface FuelingContext {
  date: string
  dayType: NutritionDayType
  daily: RecipeMacros
  slots: SlotTarget[]
  preferences: DietaryPreferences
}

/** Day type, daily target and per-slot targets for a date (default: the athlete's today). */
export async function fuelingContext(
  supabase: Client,
  userId: string,
  timeZone?: string | null,
  date?: string
): Promise<FuelingContext> {
  const day = date ?? (await getAthleteToday(supabase, userId, new Date(), timeZone))
  const [sessions, weight, preferences] = await Promise.all([
    plannedSessionsForDate(supabase, userId, day),
    userWeightKg(supabase, userId),
    userNutritionPreferences(supabase, userId),
  ])
  const dayType = classifyDayType(sessions)
  return {
    date: day,
    dayType,
    daily: dailyTargets(dayType, weight),
    slots: slotTargets(dayType, weight),
    preferences,
  }
}

const norm = (s: string) => s.trim().toLowerCase()

/** Which of the recipe's ingredients are not covered by what the athlete has. */
export function missingIngredients(recipe: Pick<Recipe, 'ingredients'>, available: string[]): string[] {
  const have = available.map(norm).filter(Boolean)
  return recipe.ingredients
    .map((i) => i.name)
    .filter((name) => !have.some((h) => norm(name).includes(h) || h.includes(norm(name))))
}

export interface SlotRecommendation {
  slot: RecipeMealSlot
  target: RecipeMacros
  card: RecipeCard | null
}

export interface RecommendOptions {
  /** Only these slots (default: every slot of the day). */
  slots?: RecipeMealSlot[]
  /** Ingredients on hand; recipes needing fewer extras rank first and cards list what is missing. */
  availableIngredients?: string[]
  /** Free text matched against title, tags and ingredients. */
  query?: string
  count?: number
  rng?: () => number
}

/**
 * Deterministic recommendation engine shared by the API and the agent tools.
 * The model never changes targets or macros: it only chooses among these cards.
 */
export async function recommendForDay(
  supabase: Client,
  userId: string,
  fueling: FuelingContext,
  opts: RecommendOptions = {}
): Promise<Array<SlotRecommendation & { cards: RecipeCard[] }>> {
  const wanted = fueling.slots.filter((s) => !opts.slots || opts.slots.includes(s.slot))
  if (wanted.length === 0) return []

  const recipes = await recipeCandidates(supabase)
  const [likeCounts, liked, history] = await Promise.all([
    recipeLikeCounts(
      supabase,
      recipes.map((r) => r.id)
    ),
    likedRecipeIds(supabase, userId),
    recentSuggestions(supabase, userId, addDays(fueling.date, -HISTORY_DAYS)),
  ])
  const { daysSinceSuggested, skippedIds } = suggestionSignals(history, fueling.date)

  const q = opts.query ? norm(opts.query) : ''
  const available = opts.availableIngredients ?? []
  const count = opts.count ?? 1

  return wanted.map((st) => {
    const inSlot = recipes.filter(
      (r) =>
        r.meal_slot === st.slot &&
        (!q ||
          [r.title, ...r.tags, ...r.ingredients.map((i) => i.name)].some((t) => norm(t).includes(q)))
    )
    const ctx = {
      dayType: fueling.dayType,
      slot: st.slot,
      target: st.macros,
      preferences: fueling.preferences,
      likeCounts,
      daysSinceSuggested,
      skippedIds,
    }
    let picked
    if (available.length) {
      // Ingredient adaptation: among eligible recipes prefer the fewest missing items, then score.
      const ranked = rankRecipes(inSlot, ctx)
      picked = ranked
        .map((s) => ({ s, miss: missingIngredients(s.recipe, available).length }))
        .sort((a, b) => a.miss - b.miss || b.s.score - a.s.score)
        .slice(0, count)
        .map((x) => x.s)
    } else {
      picked = pickRecommendations(inSlot, ctx, count, opts.rng)
    }
    const cards = picked.map((p) =>
      toCard(
        p.recipe,
        whyLine({
          dayType: fueling.dayType,
          slot: st.slot,
          likes: likeCounts.get(p.recipe.id) ?? 0,
          liked: liked.has(p.recipe.id),
          exploratory: p.exploratory,
        }),
        available.length ? missingIngredients(p.recipe, available) : undefined
      )
    )
    return { slot: st.slot, target: st.macros, card: cards[0] ?? null, cards }
  })
}

/** Record which recipes were shown (one row per recipe/slot/day; repeats are skipped). */
export async function logSuggestions(
  supabase: Client,
  userId: string,
  fueling: Pick<FuelingContext, 'date' | 'dayType'>,
  cards: RecipeCard[]
): Promise<void> {
  if (cards.length === 0) return
  const { data, error } = await supabase
    .from('recipe_suggestions')
    .select('recipe_id, meal_slot')
    .eq('user_id', userId)
    .eq('suggested_date', fueling.date)
  if (error) throw error
  const seen = new Set(
    ((data ?? []) as Array<{ recipe_id: string; meal_slot: string }>).map(
      (r) => `${r.recipe_id}:${r.meal_slot}`
    )
  )
  const rows = cards
    .filter((c) => !seen.has(`${c.id}:${c.slot}`))
    .map((c) => ({
      user_id: userId,
      recipe_id: c.id,
      suggested_date: fueling.date,
      meal_slot: c.slot,
      day_type: fueling.dayType,
      action: 'suggested' as const,
    }))
  if (rows.length === 0) return
  const { error: insErr } = await supabase.from('recipe_suggestions').insert(rows)
  if (insErr) throw insErr
}

/** Idempotent like: liking twice leaves one row. Returns false when the recipe is not visible. */
export async function likeRecipe(supabase: Client, userId: string, recipeId: string): Promise<boolean> {
  const { data: recipe, error: rErr } = await supabase
    .from('recipes')
    .select('id')
    .eq('id', recipeId)
    .maybeSingle()
  if (rErr) throw rErr
  if (!recipe) return false
  const { data: existing, error: eErr } = await supabase
    .from('recipe_likes')
    .select('recipe_id')
    .eq('user_id', userId)
    .eq('recipe_id', recipeId)
    .maybeSingle()
  if (eErr) throw eErr
  if (!existing) {
    const { error } = await supabase.from('recipe_likes').insert({ user_id: userId, recipe_id: recipeId })
    // 23505 = lost a race with a concurrent like; the end state is the same.
    if (error && (error as { code?: string }).code !== '23505') throw error
  }
  return true
}

/** Idempotent unlike: removing a missing like is a no-op. */
export async function unlikeRecipe(supabase: Client, userId: string, recipeId: string): Promise<void> {
  const { error } = await supabase
    .from('recipe_likes')
    .delete()
    .eq('user_id', userId)
    .eq('recipe_id', recipeId)
  if (error) throw error
}

export async function favoriteRecipes(supabase: Client, userId: string): Promise<Recipe[]> {
  const { data, error } = await supabase
    .from('recipe_likes')
    .select('recipe_id, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  if (error) throw error
  const ids = ((data ?? []) as Array<{ recipe_id: string }>).map((r) => r.recipe_id)
  if (ids.length === 0) return []
  const { data: recipes, error: rErr } = await supabase.from('recipes').select('*').in('id', ids)
  if (rErr) throw rErr
  const byId = new Map(((recipes ?? []) as Recipe[]).map((r) => [r.id, r]))
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
}

const clean = (v: unknown, max: number): string[] | null => {
  if (!Array.isArray(v) || v.length > 30) return null
  const out: string[] = []
  for (const x of v) {
    if (typeof x !== 'string') return null
    const t = x.trim().toLowerCase()
    if (!t || t.length > max) return null
    if (!out.includes(t)) out.push(t)
  }
  return out
}

/** Validates a preferences payload; returns null when anything is malformed. */
export function parsePreferences(body: unknown): DietaryPreferences | null {
  if (!body || typeof body !== 'object') return null
  const b = body as Record<string, unknown>
  if (typeof b.diet !== 'string' || !(DIETS as readonly string[]).includes(b.diet)) return null
  const allergies = clean(b.allergies ?? [], 40)
  const dislikes = clean(b.dislikes ?? [], 40)
  const cuisines = clean(b.cuisines ?? [], 40)
  if (!allergies || !dislikes || !cuisines) return null
  if (!allergies.every((a) => (ALLERGENS as readonly string[]).includes(a))) return null
  return { diet: b.diet as DietaryPreferences['diet'], allergies, dislikes, cuisines }
}

export async function savePreferences(
  supabase: Client,
  userId: string,
  prefs: DietaryPreferences
): Promise<void> {
  const { data, error } = await supabase
    .from('user_nutrition_preferences')
    .select('user_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  const row = { ...prefs, updated_at: new Date().toISOString() }
  const res = data
    ? await supabase.from('user_nutrition_preferences').update(row).eq('user_id', userId)
    : await supabase.from('user_nutrition_preferences').insert({ user_id: userId, ...row })
  if (res.error) throw res.error
}
