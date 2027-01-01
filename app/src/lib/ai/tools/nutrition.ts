import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import {
  askNutritionistResultSchema,
  type AskNutritionistResult,
  type RecipeCard,
} from '@/lib/nutrition/cards'
import {
  fuelingContext,
  intakeForDay,
  intakeVsTarget,
  likeRecipe,
  logSuggestions,
  recommendForDay,
} from '@/lib/nutrition/service'
import { sumMacros, type MealItem } from '@/lib/nutrition/food-composition'
import { analyzeMeal } from '@/lib/nutrition/meal-analysis'
import { claimAnalysis, MEAL_TYPES, saveMealLog } from '@/lib/nutrition/meal-log'
import { getAthleteToday } from '@/lib/plan/session-guard'
import { isIsoDate } from '@/lib/plan/dates'
import { isLocale } from '@/lib/i18n/locales'
import { scheduleMissingTranslations } from '@/lib/nutrition/translations-server'
import { hasAiShareConsent } from '@/lib/privacy/ai-context'
import type { FuelingContext, IntakeVsTarget } from '@/lib/nutrition/service'
import type { MacroRange } from '@/lib/nutrition/day-type'

/**
 * True with an active `ai_share` consent. Weight, the population estimate (from height, sex and age)
 * and every gram or millilitre figure derived from them are health data (ai-context.ts): without
 * the consent they never reach the model. A read error counts as no consent.
 */
export async function aiShareAllowed(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('health_consents')
    .select('kind, withdrawn_at')
    .eq('user_id', userId)
    .eq('kind', 'ai_share')
  if (error) return false
  return hasAiShareConsent((data ?? []) as Array<{ kind: 'ai_share'; withdrawn_at: string | null }>)
}

const perKgOnly = (m: MacroRange): MacroRange => ({ perKg: m.perKg, grams: null })

/** Pure: the fueling context as the model may see it. Without consent, g/kg and % only. */
export function fuelingForModel(f: FuelingContext, shared: boolean) {
  const est = shared ? f.weightEstimate : null
  const daily = shared ? f.daily : { ...f.daily, carbs: perKgOnly(f.daily.carbs), protein: perKgOnly(f.daily.protein) }
  let note: string
  if (!shared) {
    note =
      "The athlete has not allowed sharing health data (weight, height, age) with the AI, so no weight and no grams are given. Give the g/kg ranges only. Do not ask for the weight, do not assume one and do not convert to grams."
  } else if (f.weightKg !== null) {
    note = 'Suggested, typical ranges from published guidelines, not exact targets.'
  } else if (est) {
    note =
      "The athlete has not entered a weight. The grams use a population estimate: the average adult of the athlete's height, sex and age in the survey named in weightEstimate.source. Always call it an estimate, never the athlete's weight, say athletes are often lighter, and suggest entering a weight in Settings."
  } else {
    note =
      'The athlete has not entered a weight. Ranges are per kg only. Do not convert them to grams and do not assume a weight. Say the weight is unknown and suggest adding it in Settings.'
  }
  return {
    weightShared: shared,
    weightKnown: shared && f.weightKg !== null,
    weightKg: shared ? f.weightKg : null,
    weightEstimate: est
      ? { rangeKg: est.rangeKg, sexBasis: est.sexBasis, dataset: est.dataset, source: est.source, isEstimate: true as const }
      : null,
    daily,
    slots: f.slots.map((s) => ({
      slot: s.slot,
      share: s.share,
      carbs: shared ? s.carbs : perKgOnly(s.carbs),
      protein: shared ? s.protein : perKgOnly(s.protein),
    })),
    hydration: shared ? f.hydration : { ...f.hydration, weightKg: null, beforeMl: null },
    note,
  }
}

/** Pure: intake against the ranges as the model may see it. Without consent, no grams and no positions. */
export function intakeForModel(r: IntakeVsTarget, f: FuelingContext, shared: boolean) {
  const view = fuelingForModel(f, shared)
  if (shared) return { ...r, weightEstimate: view.weightEstimate, note: view.note }
  const none = { carbs: null, protein: null }
  return {
    ...r,
    weightKg: null,
    weightEstimate: null,
    daily: view.daily,
    position: none,
    slots: r.slots.map((s) => ({ ...s, carbs: perKgOnly(s.carbs), protein: perKgOnly(s.protein), position: none })),
    note: view.note,
  }
}

/** Cards whose title is still in the base language: translate those recipes in the background. */
async function translatePending(
  supabase: SupabaseClient<Database>,
  userId: string,
  locale: string | undefined,
  cards: RecipeCard[]
): Promise<void> {
  if (!locale) return
  const ids = cards.flatMap((c) => (c.translationPending ? [c.id] : []))
  await scheduleMissingTranslations(supabase, userId, locale, ids).catch((e) =>
    console.error('[ai/nutrition] translation schedule failed:', e instanceof Error ? e.message : String(e))
  )
}

const slotEnum = z.enum(['pre', 'during', 'post', 'main'])

/** Items below this confidence are reported so the athlete confirms the portion. */
export const LOW_CONFIDENCE = 0.6

const AMOUNT_UNITS =
  'kg|g|gr|mg|ml|cl|dl|l|oz|lb|lbs|gram|grams|gramme|grammes|kilo|kilos|cup|cups|tasse|tasses|slice|slices|tranche|tranches|piece|pieces|pièce|pièces|bowl|bowls|bol|bols|tbsp|tsp|cuillère|cuillères'
const NUMBER_WORDS =
  'one|two|three|four|five|six|seven|eight|nine|ten|half|a couple|deux|trois|quatre|cinq|sept|huit|neuf|dix|demi|demie'

/**
 * True when the athlete's own words give an amount: a number next to a unit
 * ("150 g", "2 cups"), or a number word followed by a word ("two eggs", "deux
 * pommes"). A bare digit ("at 12:30", "after my 5k") and the French articles
 * "un"/"une" do not count.
 */
export function describesQuantities(text: string): boolean {
  return (
    new RegExp(`\\d+(?:[.,]\\d+)?\\s*(?:${AMOUNT_UNITS})(?![\\p{L}\\d])`, 'iu').test(text) ||
    new RegExp(`(?<![\\p{L}])(?:${NUMBER_WORDS})\\s+\\p{L}{2,}`, 'iu').test(text) ||
    new RegExp(`(?<![\\p{L}])(?:${AMOUNT_UNITS})\\s+(?:of|de|d')`, 'iu').test(text)
  )
}

/** Text description to foods and grams with computed macros. Replaced in tests. */
export type IdentifyMealText = (text: string) => Promise<MealItem[]>

/**
 * Nutrition tools, built per request with the RLS-scoped client. Targets and
 * macros come from deterministic code; the model only picks and adapts.
 */
export function buildNutritionTools(
  supabase: SupabaseClient<Database>,
  userId: string,
  timeZone?: string | null,
  /** Language of the recipe cards (the user's `language` setting). Default: English. */
  locale?: string | null,
  /** Overrides the model-backed meal identification (tests). */
  identifyText: IdentifyMealText = (text) => analyzeMeal(userId, { text, locale })
) {
  const cardLocale = isLocale(locale) ? locale : undefined
  const getDayFuelingTarget = createTool({
    id: 'getDayFuelingTarget',
    description:
      "Get the athlete's fueling plan for a day: day type (rest/easy/quality/long/strength) derived from the planned sessions, the suggested daily ranges (carbohydrate and protein in g/kg, plus grams when the weight is shared and known or estimated; fat as % of energy) with their source, the per-slot ranges (pre/during/post/main), carbohydrate per hour for planned sessions over 60 min, typical hydration ranges, plus dietary preferences. These are ranges from published guidelines, not exact targets. Follow the returned note: when weightEstimate is set the grams come from a population estimate (say so, it is not the athlete's weight); when there are no grams, give the g/kg ranges and never convert them to grams. Defaults to today.",
    inputSchema: z.object({
      date: z.string().optional().describe('YYYY-MM-DD; omit for today'),
    }),
    execute: async (inputData) => {
      const date = inputData.date && isIsoDate(inputData.date) ? inputData.date : undefined
      const [f, shared] = await Promise.all([
        fuelingContext(supabase, userId, timeZone, date, { locale }),
        aiShareAllowed(supabase, userId),
      ])
      const v = fuelingForModel(f, shared)
      return {
        date: f.date,
        dayType: f.dayType,
        trainingLoad: f.daily.load,
        weightShared: v.weightShared,
        weightKnown: v.weightKnown,
        weightKg: v.weightKg,
        weightEstimate: v.weightEstimate,
        dailyRanges: {
          carbs: v.daily.carbs,
          protein: v.daily.protein,
          fatPctOfEnergy: v.daily.fatPctOfEnergy,
          source: v.daily.source,
        },
        slots: v.slots,
        duringExercise: f.duringExercise,
        hydration: v.hydration,
        note: v.note,
        preferences: f.preferences,
      }
    },
  })

  const searchRecipes = createTool({
    id: 'searchRecipes',
    description:
      'Pick recipe cards that fit the athlete day type and slot targets. Hard-excludes allergens and diet conflicts. Pass availableIngredients to favor recipes needing fewer extra items (cards list missingIngredients). Never invent recipes or macros: only use returned cards.',
    inputSchema: z.object({
      date: z.string().optional().describe('YYYY-MM-DD; omit for today'),
      slot: slotEnum.optional().describe('Restrict to one timing slot'),
      query: z.string().max(60).optional().describe('Keyword in title, tag or ingredient'),
      availableIngredients: z.array(z.string().max(40)).max(40).optional(),
      count: z.number().min(1).max(5).default(3),
    }),
    execute: async (inputData) => {
      const date = inputData.date && isIsoDate(inputData.date) ? inputData.date : undefined
      const f = await fuelingContext(supabase, userId, timeZone, date, { locale })
      const recs = await recommendForDay(supabase, userId, f, {
        slots: inputData.slot ? [inputData.slot] : undefined,
        query: inputData.query,
        availableIngredients: inputData.availableIngredients,
        count: inputData.count,
        locale: cardLocale,
      })
      const cards: RecipeCard[] = recs.flatMap((r) => r.cards)
      await logSuggestions(supabase, userId, f, cards).catch(() => {})
      await translatePending(supabase, userId, cardLocale, cards)
      return { dayType: f.dayType, cards }
    },
  })

  const saveLike = createTool({
    id: 'saveLike',
    description:
      'Save a recipe to the athlete favorites (a like). Liked recipes are recommended more often. Only call when the athlete says they like a recipe. Safe to repeat.',
    inputSchema: z.object({ recipeId: z.string().uuid() }),
    execute: async (inputData) => {
      const ok = await likeRecipe(supabase, userId, inputData.recipeId)
      return ok ? { liked: true } : { liked: false, error: 'Recipe not found.' }
    },
  })

  const logMeal = createTool({
    id: 'logMeal',
    description:
      "Log a meal the athlete describes in text. Foods and grams are identified, then ALL macros are computed by code from a food table; you never supply or estimate nutrition values. Set quantitiesStated=true ONLY when the athlete themselves gave amounts (grams, cups, pieces); then, if every food is recognised with good confidence, the meal is saved. Otherwise it returns status 'draft' (nothing saved): show the items and ask the athlete to confirm or correct the portions. Foods listed in unmatched have no macros: say so, never guess them.",
    inputSchema: z.object({
      description: z.string().min(1).max(500).describe("The athlete's description of what they ate, in their words, including any quantities"),
      quantitiesStated: z.boolean().describe('true only if the athlete gave the amounts themselves'),
      mealType: z.enum(MEAL_TYPES).optional(),
      date: z.string().optional().describe('YYYY-MM-DD; omit for today'),
    }),
    execute: async (inputData) => {
      if (inputData.date && !isIsoDate(inputData.date)) {
        return { status: 'error' as const, error: 'Invalid date: use YYYY-MM-DD, or omit it for today. Ask the athlete which day they mean.' }
      }
      if (!(await claimAnalysis(supabase, userId))) {
        return { status: 'error' as const, error: 'Daily meal analysis limit reached.' }
      }
      let items: MealItem[]
      try {
        items = await identifyText(inputData.description)
      } catch (e) {
        console.error('[ai/nutrition] logMeal identify failed:', e instanceof Error ? e.message : String(e))
        return { status: 'error' as const, error: 'Could not identify the meal. Ask the athlete to rephrase.' }
      }
      const unmatched = items.filter((i) => !i.matched).map((i) => i.name)
      const lowConfidence = items.filter((i) => i.confidence < LOW_CONFIDENCE).map((i) => i.name)
      const totals = sumMacros(items)
      const canSave = inputData.quantitiesStated && describesQuantities(inputData.description) && unmatched.length === 0 && lowConfidence.length === 0 && items.length > 0
      if (!canSave) {
        return { status: 'draft' as const, items, totals, unmatched, lowConfidence }
      }
      const date = inputData.date && isIsoDate(inputData.date) ? inputData.date : await getAthleteToday(supabase, userId, new Date(), timeZone)
      const { log, items: saved } = await saveMealLog(supabase, userId, {
        items,
        mealType: inputData.mealType ?? null,
        localDate: date,
        source: 'text',
      })
      return { status: 'saved' as const, logId: log.id, date, items: saved, totals: sumMacros(saved), unmatched, lowConfidence }
    },
  })

  const getIntakeSoFar = createTool({
    id: 'getIntakeSoFar',
    description:
      "What the athlete has logged for a day versus the suggested ranges: intake totals, the daily ranges (g/kg, grams when the weight is known), where carbs and protein sit against the gram range (below, within, above), the share of energy from fat, per slot too. There is no single target and no calorie target. Follow the returned note. When the gram ranges are null, never convert to grams; when weightEstimate is set, the grams come from a population estimate, not the athlete's weight. totals.unmatched > 0 means some logged foods had no macros, so intake is a lower bound. Defaults to today.",
    inputSchema: z.object({
      date: z.string().optional().describe('YYYY-MM-DD; omit for today'),
    }),
    execute: async (inputData) => {
      if (inputData.date && !isIsoDate(inputData.date)) {
        return { status: 'error' as const, error: 'Invalid date: use YYYY-MM-DD, or omit it for today. Ask the athlete which day they mean.' }
      }
      const [f, shared] = await Promise.all([
        fuelingContext(supabase, userId, timeZone, inputData.date || undefined, { locale }),
        aiShareAllowed(supabase, userId),
      ])
      const intake = await intakeForDay(supabase, userId, f.date)
      return { ...intakeForModel(intakeVsTarget(f, intake), f, shared), meals: intake.logs.length }
    },
  })

  return { getDayFuelingTarget, searchRecipes, saveLike, logMeal, getIntakeSoFar }
}

/**
 * Coach-facing delegate. Cards are chosen by the deterministic engine and
 * validated against the card schema; the optional NutritionAgent only adds a
 * short note about those same cards, so a model failure never loses them.
 */
export function buildAskNutritionistTool(
  supabase: SupabaseClient<Database>,
  userId: string,
  timeZone?: string | null,
  runAgent?: (question: string, shownCards: RecipeCard[]) => Promise<string | null>,
  /** Language of the recipe cards (the user's `language` setting). Default: English. */
  locale?: string | null
) {
  const cardLocale = isLocale(locale) ? locale : undefined
  return createTool({
    id: 'askNutritionist',
    description:
      'Ask the nutrition specialist what the athlete should eat or drink for a day (pre/during/post/main). Returns structured recipe cards that the app renders, plus a short note. Use for any food, fueling, recipe or "what should I eat" question, including ingredients the athlete has on hand.',
    inputSchema: z.object({
      question: z.string().min(1).max(500).describe("The athlete's request in their words"),
      date: z.string().optional().describe('YYYY-MM-DD; omit for today'),
      slot: slotEnum.optional().describe('Restrict to one timing slot'),
      availableIngredients: z.array(z.string().max(40)).max(40).optional(),
    }),
    outputSchema: askNutritionistResultSchema,
    execute: async (inputData): Promise<AskNutritionistResult> => {
      const date = inputData.date && isIsoDate(inputData.date) ? inputData.date : undefined
      const f = await fuelingContext(supabase, userId, timeZone, date, { locale })
      const recs = await recommendForDay(supabase, userId, f, {
        slots: inputData.slot ? [inputData.slot] : undefined,
        availableIngredients: inputData.availableIngredients,
        count: inputData.slot ? 3 : 1,
        locale: cardLocale,
      })
      const cards = recs.flatMap((r) => r.cards)
      await logSuggestions(supabase, userId, f, cards).catch(() => {})
      await translatePending(supabase, userId, cardLocale, cards)
      let note: string | null = null
      if (runAgent) {
        try {
          note = await runAgent(inputData.question, cards)
        } catch (e) {
          console.error('[ai/nutrition] agent failed:', e instanceof Error ? e.message : String(e))
        }
      }
      return askNutritionistResultSchema.parse({ dayType: f.dayType, cards, note })
    },
  })
}
