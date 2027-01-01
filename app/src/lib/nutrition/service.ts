import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, MealType, NutritionLog, Recipe } from '@/types/database'
import { getAthleteToday } from '@/lib/plan/session-guard'
import { addDays } from '@/lib/plan/dates'
import {
  likedRecipeIds,
  plannedSessionsForDate,
  recentSuggestions,
  recipeCandidates,
  recipeLikeCounts,
  suggestionSignals,
  userEstimateInputs,
  userNutritionPreferences,
  userWeightKg,
} from '@/lib/ai/data/nutrition'
import { ageYears } from '@/lib/athlete/formulas'
import {
  estimatedWeightFromPopulation,
  populationDatasetForLocale,
  type PopulationWeightEstimate,
} from '@/lib/athlete/population-weight'
import { EMPTY_TOTALS, sumMacros, type MacroTotals } from './food-composition'
import {
  classifyDayType,
  dailyTargets,
  usableWeightKg,
  rankingTarget,
  slotTargets,
  type DailyTargets,
  type SlotTarget,
} from './day-type'
import { duringExerciseCarbs, type DuringExerciseCarbs } from './during-exercise'
import { hydrationGuidance, type HydrationGuidance } from './hydration'
import { pickRecommendations, rankRecipes } from './ranking'
import { toCard, whyLine, type RecipeCard } from './cards'
import { loadTranslations, localizeRecipes, translationsDisabled, type RecipeTranslation } from './translations'
import {
  ALLERGENS,
  MEAL_SLOTS,
  DIETS,
  type DietaryPreferences,
  type NutritionDayType,
  type RecipeMealSlot,
} from './types'

type Client = SupabaseClient<Database>

const HISTORY_DAYS = 30

/** Each missing ingredient scales the score by this factor (bounded, so fit and likes still count). */
const MISSING_INGREDIENT_FACTOR = 0.8
const MAX_COUNTED_MISSING = 5

/** Small deterministic PRNG (mulberry32) seeded from a string, so a day's pick is stable. */
export function seededRng(seed: string): () => number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A planned endurance session over this many minutes gets a during-exercise carbohydrate line. */
export const DURING_LINE_MIN_MINUTES = 60

export interface SessionFuel {
  sessionId: string
  sportType: string
  sessionType: string | null
  minutes: number
  carbs: DuringExerciseCarbs
}

export interface FuelingContext {
  date: string
  dayType: NutritionDayType
  /** Current weight (profiles.weight_kg) or null. Never the estimate. */
  weightKg: number | null
  /**
   * Population estimate used for the grams when no weight is entered (null otherwise, or when
   * height, age or the survey age range is missing). Hydration never uses it.
   */
  weightEstimate: PopulationWeightEstimate | null
  daily: DailyTargets
  slots: SlotTarget[]
  /** Planned endurance sessions over 60 min with their carbohydrate-per-hour band (gym sessions excluded). */
  duringExercise: SessionFuel[]
  hydration: HydrationGuidance
  preferences: DietaryPreferences
}

/** Pure: during-exercise carbohydrate bands for the day's planned endurance sessions over 60 min. */
export function sessionFuels(
  sessions: ReadonlyArray<{
    id: string
    sport_type: string
    session_type?: string | null
    target_duration_s?: number | null
    status?: string | null
  }>
): SessionFuel[] {
  return sessions.flatMap((s) => {
    if (s.status === 'skipped' || s.sport_type === 'gym') return []
    const minutes = (s.target_duration_s ?? 0) / 60
    if (minutes <= DURING_LINE_MIN_MINUTES) return []
    const carbs = duringExerciseCarbs(minutes)
    return carbs
      ? [{ sessionId: s.id, sportType: s.sport_type, sessionType: s.session_type ?? null, minutes: Math.round(minutes), carbs }]
      : []
  })
}

/**
 * Day type, daily ranges and per-slot ranges for a date (default: the athlete's today).
 * `locale` picks the population table for the weight estimate: 'fr' uses ESTEBAN 2015, any other
 * value (or none) NHANES 2021-2023.
 */
export async function fuelingContext(
  supabase: Client,
  userId: string,
  timeZone?: string | null,
  date?: string,
  opts: { locale?: string | null } = {}
): Promise<FuelingContext> {
  const day = date ?? (await getAthleteToday(supabase, userId, new Date(), timeZone))
  const [sessions, weight, preferences] = await Promise.all([
    plannedSessionsForDate(supabase, userId, day),
    // profiles.weight_kg: the metrics API keeps it equal to the latest athlete_metrics weight (AGENTS.md #129).
    userWeightKg(supabase, userId),
    userNutritionPreferences(supabase, userId),
  ])
  const dayType = classifyDayType(sessions)
  let estimate: PopulationWeightEstimate | null = null
  if (usableWeightKg(weight) === null) {
    const p = await userEstimateInputs(supabase, userId)
    estimate = estimatedWeightFromPopulation({
      gender: p.gender,
      heightCm: p.height_cm,
      ageYears: ageYears(p.date_of_birth, day),
      dataset: populationDatasetForLocale(opts.locale),
    })
  }
  const daily = dailyTargets(dayType, weight, estimate)
  return {
    date: day,
    dayType,
    weightKg: daily.weightKg,
    weightEstimate: daily.weightEstimate,
    daily,
    slots: slotTargets(dayType, weight, estimate),
    duringExercise: sessionFuels(sessions),
    hydration: hydrationGuidance(weight),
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
  target: SlotTarget
  card: RecipeCard | null
}

export interface RecommendOptions {
  /** Only these slots (default: every slot of the day). */
  slots?: RecipeMealSlot[]
  /** Ingredients on hand; recipes needing extras are scored down and cards list what is missing. */
  availableIngredients?: string[]
  /** Free text matched against title, tags and ingredients. */
  query?: string
  count?: number
  /** Language of the cards (default: the recipes' base language). Missing translations come back pending. */
  locale?: string
  /** Defaults to a PRNG seeded from user, date and slot. */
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
  // Only earlier days feed freshness. Rows logged for this date are what we showed
  // (or will show) today, and penalising them would swap the pick on every reload.
  // Recipes the athlete skipped today are dropped from today's candidates (a reload shows the next best).
  const skippedToday = new Set(
    history
      .filter((h) => h.suggested_date === fueling.date && h.action === 'skipped')
      .map((h) => `${h.recipe_id}:${h.meal_slot}`)
  )
  const { daysSinceSuggested, skippedIds } = suggestionSignals(
    history.filter((h) => h.suggested_date < fueling.date),
    fueling.date
  )

  // Translations are only overlaid for display and text search. Ranking, allergen and dislike
  // checks keep using the canonical recipe, so a translated name can never bypass them.
  const locale = opts.locale
  const needsTranslation = (r: Recipe) => !!locale && (r.base_locale ?? 'en') !== locale
  let allTranslations: Map<string, RecipeTranslation> | undefined
  if (locale && opts.query) {
    allTranslations = await loadTranslations(
      supabase,
      recipes.filter(needsTranslation).map((r) => r.id),
      locale
    )
  }

  const q = opts.query ? norm(opts.query) : ''
  const available = opts.availableIngredients ?? []
  const count = opts.count ?? 1

  const built = wanted.map((st) => {
    const inSlot = recipes.filter(
      (r) =>
        r.meal_slot === st.slot &&
        !skippedToday.has(`${r.id}:${st.slot}`) &&
        (!q ||
          [r.title, ...r.tags, ...r.ingredients.map((i) => i.name)].some((t) => norm(t).includes(q)) ||
          matchesTranslation(allTranslations?.get(r.id), q))
    )
    const ctx = {
      dayType: fueling.dayType,
      slot: st.slot,
      target: rankingTarget(st),
      preferences: fueling.preferences,
      likeCounts,
      daysSinceSuggested,
      skippedIds,
    }
    let picked
    if (available.length) {
      // Ingredient adaptation: each missing item scales the score down by a bounded factor,
      // so day-type fit, macro fit and likes still decide between similar recipes.
      picked = rankRecipes(inSlot, ctx)
        .map((s) => {
          const miss = Math.min(missingIngredients(s.recipe, available).length, MAX_COUNTED_MISSING)
          return { s, adjusted: s.score * MISSING_INGREDIENT_FACTOR ** miss }
        })
        .sort((a, b) => b.adjusted - a.adjusted || b.s.score - a.s.score)
        .slice(0, count)
        .map((x) => x.s)
    } else {
      // Seeded per user, date and slot: repeat requests the same day give the same pick.
      const rng = opts.rng ?? seededRng(`${userId}|${fueling.date}|${st.slot}`)
      picked = pickRecommendations(inSlot, ctx, count, rng)
    }
    return { st, picked }
  })

  // One lookup for every picked recipe, then cards carry the localized title.
  const pickedRecipes = built.flatMap((b) => b.picked.map((p) => p.recipe))
  const localized = locale
    ? await localizeRecipes(supabase, pickedRecipes, locale, allTranslations)
    : { recipes: pickedRecipes, missing: [] as string[] }
  const byId = new Map(localized.recipes.map((r) => [r.id, r]))
  const pending = new Set(translationsDisabled() ? [] : localized.missing)

  return built.map(({ st, picked }) => {
    const cards = picked.map((p) => {
      const parts = {
        dayType: fueling.dayType,
        slot: st.slot,
        likes: likeCounts.get(p.recipe.id) ?? 0,
        liked: liked.has(p.recipe.id),
        exploratory: p.exploratory,
      }
      return toCard(
        byId.get(p.recipe.id) ?? p.recipe,
        whyLine(parts),
        available.length ? missingIngredients(p.recipe, available) : undefined,
        parts,
        pending.has(p.recipe.id)
      )
    })
    return { slot: st.slot, target: st, card: cards[0] ?? null, cards }
  })
}

function matchesTranslation(tr: RecipeTranslation | undefined, q: string): boolean {
  if (!tr) return false
  return [tr.title, ...tr.ingredients.map((i) => i.name)].some((t) => norm(t).includes(q))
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
  if (!insErr) return
  // 23505 = a concurrent request logged the same recipe/slot/day (unique index). Retry row by
  // row so one duplicate does not drop the others.
  if ((insErr as { code?: string }).code !== '23505') throw insErr
  for (const row of rows) {
    const { error } = await supabase.from('recipe_suggestions').insert(row)
    if (error && (error as { code?: string }).code !== '23505') throw error
  }
}

/**
 * Marks today's suggestion of a recipe as skipped (the existing 'skipped' action, which the
 * ranking penalises on later days). Creates the row when it was never logged. Returns false
 * when the recipe is not visible to the user.
 */
export async function skipRecipe(
  supabase: Client,
  userId: string,
  fueling: Pick<FuelingContext, 'date' | 'dayType'>,
  recipeId: string,
  slot: RecipeMealSlot
): Promise<boolean> {
  const { data: recipe, error: rErr } = await supabase
    .from('recipes')
    .select('id')
    .eq('id', recipeId)
    .maybeSingle()
  if (rErr) throw rErr
  if (!recipe) return false
  const { data: existing, error: eErr } = await supabase
    .from('recipe_suggestions')
    .select('id')
    .eq('user_id', userId)
    .eq('recipe_id', recipeId)
    .eq('suggested_date', fueling.date)
    .eq('meal_slot', slot)
    .maybeSingle()
  if (eErr) throw eErr
  if (existing) {
    const { error } = await supabase
      .from('recipe_suggestions')
      .update({ action: 'skipped' })
      .eq('id', (existing as { id: string }).id)
    if (error) throw error
    return true
  }
  const { error } = await supabase.from('recipe_suggestions').insert({
    user_id: userId,
    recipe_id: recipeId,
    suggested_date: fueling.date,
    meal_slot: slot,
    day_type: fueling.dayType,
    action: 'skipped',
  })
  // 23505 = a concurrent request logged the row first; skip it there.
  if (error && (error as { code?: string }).code === '23505') {
    const { error: uErr } = await supabase
      .from('recipe_suggestions')
      .update({ action: 'skipped' })
      .eq('user_id', userId)
      .eq('recipe_id', recipeId)
      .eq('suggested_date', fueling.date)
      .eq('meal_slot', slot)
    if (uErr) throw uErr
  } else if (error) throw error
  return true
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

// --- meal intake vs target --------------------------------------------------------------------

/** Which timing slot a logged meal counts toward. Breakfast, lunch, dinner and snacks are regular meals. */
export const MEAL_TYPE_SLOT: Record<MealType, RecipeMealSlot> = {
  breakfast: 'main',
  lunch: 'main',
  dinner: 'main',
  snack: 'main',
  'pre-workout': 'pre',
  'post-workout': 'post',
}

export interface DayIntake {
  date: string
  logs: NutritionLog[]
  /** Sum of every confirmed log of the day. `unmatched` counts foods with no macros. */
  total: MacroTotals
  /** Totals per slot, for the slots that have at least one log. Logs without a meal type are not in any slot. */
  bySlot: Partial<Record<RecipeMealSlot, MacroTotals>>
}

/** A log's stored macros (written by the server from food-composition), or zeros. */
function logMacros(log: Pick<NutritionLog, 'macros' | 'items'>): MacroTotals {
  const m = log.macros as Partial<MacroTotals> | null
  const items = Array.isArray(log.items) ? (log.items as Array<{ macros: unknown }>) : []
  const unmatched = items.filter((i) => !i.macros).length
  return {
    kcal: Number(m?.kcal) || 0,
    protein_g: Number(m?.protein_g) || 0,
    carbs_g: Number(m?.carbs_g) || 0,
    fat_g: Number(m?.fat_g) || 0,
    fiber_g: Number(m?.fiber_g) || 0,
    unmatched,
  }
}

/** Pure: totals overall and per slot from a day's logs. */
export function summarizeIntake(date: string, logs: NutritionLog[]): DayIntake {
  const per = logs.map((l) => ({ log: l, m: logMacros(l) }))
  const add = (xs: MacroTotals[]): MacroTotals => {
    const t = sumMacros(xs.map((m) => ({ macros: m })))
    return { ...t, unmatched: xs.reduce((n, m) => n + m.unmatched, 0) }
  }
  const bySlot: Partial<Record<RecipeMealSlot, MacroTotals>> = {}
  for (const slot of MEAL_SLOTS) {
    const inSlot = per.filter((p) => p.log.meal_type && MEAL_TYPE_SLOT[p.log.meal_type] === slot)
    if (inSlot.length) bySlot[slot] = add(inSlot.map((p) => p.m))
  }
  return { date, logs, total: logs.length ? add(per.map((p) => p.m)) : { ...EMPTY_TOTALS }, bySlot }
}

/** Confirmed meals the athlete logged for a local day. */
export async function intakeForDay(supabase: Client, userId: string, date: string): Promise<DayIntake> {
  const { data, error } = await supabase
    .from('nutrition_logs')
    .select('*')
    .eq('user_id', userId)
    .eq('local_date', date)
    .eq('status', 'confirmed')
    .order('logged_at', { ascending: true })
  if (error) throw error
  return summarizeIntake(date, (data ?? []) as NutritionLog[])
}

export interface RangePosition {
  state: 'below' | 'within' | 'above'
  /** Grams still missing to reach the low end of the range (0 when within or above). */
  toMinG: number
  /** Grams above the high end of the range (0 when within or below). */
  overMaxG: number
}

/** Pure: where an amount sits against a gram range. Null without a range (weight unknown). */
export function rangePosition(eaten: number, range: { min: number; max: number } | null): RangePosition | null {
  if (!range) return null
  const r1 = (n: number) => Math.round(n * 10) / 10
  if (eaten < range.min) return { state: 'below', toMinG: r1(range.min - eaten), overMaxG: 0 }
  if (eaten > range.max) return { state: 'above', toMinG: 0, overMaxG: r1(eaten - range.max) }
  return { state: 'within', toMinG: 0, overMaxG: 0 }
}

export interface IntakeVsTarget {
  date: string
  dayType: NutritionDayType
  weightKg: number | null
  /** Suggested ranges. Grams are null when the weight is unknown. */
  daily: DailyTargets
  intake: MacroTotals
  /** Intake against the gram ranges. Null when the weight is unknown. */
  position: { carbs: RangePosition | null; protein: RangePosition | null }
  /** Share of the logged energy that came from fat, in percent. Null when nothing is logged. */
  fatPctOfIntakeEnergy: number | null
  slots: Array<{
    slot: RecipeMealSlot
    carbs: SlotTarget['carbs']
    protein: SlotTarget['protein']
    intake: MacroTotals
    position: { carbs: RangePosition | null; protein: RangePosition | null }
  }>
}

/** Pure: intake against the daily and per-slot suggested ranges. There is no single target to subtract. */
export function intakeVsTarget(f: FuelingContext, intake: DayIntake): IntakeVsTarget {
  const pos = (t: { carbs: SlotTarget['carbs']; protein: SlotTarget['protein'] }, m: MacroTotals) => ({
    carbs: rangePosition(m.carbs_g, t.carbs.grams),
    protein: rangePosition(m.protein_g, t.protein.grams),
  })
  return {
    date: f.date,
    dayType: f.dayType,
    weightKg: f.weightKg,
    daily: f.daily,
    intake: intake.total,
    position: pos(f.daily, intake.total),
    fatPctOfIntakeEnergy:
      intake.total.kcal > 0 ? Math.round(((intake.total.fat_g * 9) / intake.total.kcal) * 1000) / 10 : null,
    slots: f.slots.map((s) => {
      const eaten = intake.bySlot[s.slot] ?? { ...EMPTY_TOTALS }
      return { slot: s.slot, carbs: s.carbs, protein: s.protein, intake: eaten, position: pos(s, eaten) }
    }),
  }
}
