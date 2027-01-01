import type { Recipe, RecipeMacros } from '@/types/database'
import type { DietaryPreferences, NutritionDayType, RecipeMealSlot } from './types'

/** Weight of the like boost: multiplier = 1 + LIKE_WEIGHT * ln(1 + likes). */
export const LIKE_WEIGHT = 0.35
/** Share of recommendations reserved for exploration. */
export const EXPLORATION_RATE = 0.2
/** Fit multiplier when a recipe is not tagged for the day type. */
export const OFF_DAY_TYPE_FIT = 0.35
export const SKIPPED_PENALTY = 0.5
export const DISLIKED_PENALTY = 0.2
export const CUISINE_BOOST = 1.15
/** Days after which a previously suggested recipe is fully fresh again. */
export const FRESH_AFTER_DAYS = 14

export type RankableRecipe = Pick<
  Recipe,
  | 'id'
  | 'title'
  | 'ingredients'
  | 'macros'
  | 'day_types'
  | 'meal_slot'
  | 'diet_tags'
  | 'allergens'
  | 'tags'
>

export interface RankingContext {
  dayType: NutritionDayType
  slot: RecipeMealSlot
  /**
   * Centre of the slot's suggested ranges (see rankingTarget), or null when the athlete's weight is
   * unknown. Null means ranking ignores macro closeness. A missing field is ignored the same way.
   */
  target: Partial<RecipeMacros> | null
  preferences: DietaryPreferences
  /** recipe id -> number of likes across users. */
  likeCounts?: ReadonlyMap<string, number> | Record<string, number>
  /** recipe id -> whole days since the user was last shown it. */
  daysSinceSuggested?: ReadonlyMap<string, number> | Record<string, number>
  /** recipe ids the user recently skipped. */
  skippedIds?: ReadonlySet<string> | readonly string[]
}

export interface ScoredRecipe<T extends RankableRecipe = RankableRecipe> {
  recipe: T
  score: number
  /** True when picked by the exploration slot rather than by score. */
  exploratory?: boolean
}

const norm = (s: string) => s.trim().toLowerCase()

function lookup(m: RankingContext['likeCounts'], id: string): number | undefined {
  if (!m) return undefined
  return m instanceof Map ? m.get(id) : (m as Record<string, number>)[id]
}

function has(set: RankingContext['skippedIds'], id: string): boolean {
  if (!set) return false
  return set instanceof Set ? set.has(id) : Array.isArray(set) && set.includes(id)
}

function textHits(recipe: RankableRecipe, terms: string[]): boolean {
  const hay = [recipe.title, ...recipe.ingredients.map((i) => i.name)].map(norm)
  return terms
    .map(norm)
    .filter(Boolean)
    .some((t) => hay.some((h) => h.includes(t)))
}

/** Diet hierarchy: a vegan recipe is also vegetarian and pescatarian; vegetarian is also pescatarian. */
export function matchesDiet(recipe: RankableRecipe, diet: DietaryPreferences['diet']): boolean {
  const t = recipe.diet_tags
  switch (diet) {
    case 'omnivore':
      return true
    case 'vegan':
      return t.includes('vegan')
    case 'vegetarian':
      return t.includes('vegan') || t.includes('vegetarian')
    case 'pescatarian':
      return t.includes('vegan') || t.includes('vegetarian') || t.includes('pescatarian')
  }
}

/** Hard exclusion: a recipe the user must never be offered. */
export function isExcluded(recipe: RankableRecipe, prefs: DietaryPreferences): boolean {
  if (!matchesDiet(recipe, prefs.diet)) return true
  const allergies = prefs.allergies.map(norm).filter(Boolean)
  if (allergies.length === 0) return false
  if (recipe.allergens.map(norm).some((a) => allergies.includes(a))) return true
  return textHits(recipe, allergies)
}

function relErr(actual: number, target: number): number {
  if (target <= 0) return 0
  return Math.min(1, Math.abs(actual - target) / target)
}

/**
 * 1 when macros match the target, towards 0 as kcal, carbs and protein drift away. Only the target
 * fields that are present count. With no target the fit is neutral (1): nothing is guessed.
 */
export function macroFit(macros: RecipeMacros, target: Partial<RecipeMacros> | null): number {
  if (!target) return 1
  const errs: number[] = []
  if (target.kcal !== undefined) errs.push(relErr(macros.kcal, target.kcal))
  if (target.carbs_g !== undefined) errs.push(relErr(macros.carbs_g, target.carbs_g))
  if (target.protein_g !== undefined) errs.push(relErr(macros.protein_g, target.protein_g))
  if (errs.length === 0) return 1
  return 1 - errs.reduce((a, b) => a + b, 0) / errs.length
}

/** Slot match is required; day type match is preferred; then macro closeness. */
export function fit(
  recipe: RankableRecipe,
  ctx: Pick<RankingContext, 'dayType' | 'slot' | 'target'>
): number {
  if (recipe.meal_slot !== ctx.slot) return 0
  const dayFactor = recipe.day_types.includes(ctx.dayType) ? 1 : OFF_DAY_TYPE_FIT
  // Floor so a far-off macro match still ranks above zero and likes can matter.
  return dayFactor * (0.2 + 0.8 * macroFit(recipe.macros, ctx.target))
}

export function likeMultiplier(likes: number): number {
  return 1 + LIKE_WEIGHT * Math.log(1 + Math.max(0, likes))
}

/** 1 for never or long ago, down to 0.2 when shown today. */
export function freshnessPenalty(daysSince: number | undefined): number {
  if (daysSince === undefined) return 1
  const d = Math.max(0, daysSince)
  return Math.min(1, 0.2 + 0.8 * (d / FRESH_AFTER_DAYS))
}

/** Score of one recipe, or null when it is hard-excluded or in the wrong slot. */
export function scoreRecipe<T extends RankableRecipe>(
  recipe: T,
  ctx: RankingContext
): ScoredRecipe<T> | null {
  if (isExcluded(recipe, ctx.preferences)) return null
  const f = fit(recipe, ctx)
  if (f <= 0) return null
  let score =
    f *
    likeMultiplier(lookup(ctx.likeCounts, recipe.id) ?? 0) *
    freshnessPenalty(lookup(ctx.daysSinceSuggested, recipe.id))
  if (has(ctx.skippedIds, recipe.id)) score *= SKIPPED_PENALTY
  if (textHits(recipe, ctx.preferences.dislikes)) score *= DISLIKED_PENALTY
  const cuisines = ctx.preferences.cuisines.map(norm).filter(Boolean)
  if (cuisines.length && recipe.tags.map(norm).some((t) => cuisines.includes(t)))
    score *= CUISINE_BOOST
  return { recipe, score }
}

/** All eligible recipes, best first. Ties break on id so the order is stable. */
export function rankRecipes<T extends RankableRecipe>(
  recipes: readonly T[],
  ctx: RankingContext
): ScoredRecipe<T>[] {
  return recipes
    .map((r) => scoreRecipe(r, ctx))
    .filter((s): s is ScoredRecipe<T> => s !== null)
    .sort((a, b) => b.score - a.score || a.recipe.id.localeCompare(b.recipe.id))
}

/**
 * Pick `count` recommendations. Each pick is the best remaining recipe, except
 * with probability `explorationRate` it is a random one from the lower half
 * (or any remaining one if few are left), so new recipes get a chance.
 * `rng` returns [0, 1) and is injectable for deterministic tests.
 */
export function pickRecommendations<T extends RankableRecipe>(
  recipes: readonly T[],
  ctx: RankingContext,
  count: number,
  rng: () => number = Math.random,
  explorationRate: number = EXPLORATION_RATE
): ScoredRecipe<T>[] {
  const pool = rankRecipes(recipes, ctx)
  const out: ScoredRecipe<T>[] = []
  while (out.length < count && pool.length > 0) {
    const explore = pool.length > 1 && rng() < explorationRate
    if (explore) {
      const start = Math.floor(pool.length / 2)
      const idx =
        start + Math.min(Math.floor(rng() * (pool.length - start)), pool.length - start - 1)
      const [picked] = pool.splice(idx, 1)
      out.push({ ...picked, exploratory: true })
    } else {
      out.push(pool.shift()!)
    }
  }
  return out
}
