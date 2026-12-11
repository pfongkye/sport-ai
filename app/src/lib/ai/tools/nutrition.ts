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
  likeRecipe,
  logSuggestions,
  recommendForDay,
} from '@/lib/nutrition/service'
import { isIsoDate } from '@/lib/plan/dates'
import { isLocale } from '@/lib/i18n/locales'
import { scheduleMissingTranslations } from '@/lib/nutrition/translations-server'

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

/**
 * Nutrition tools, built per request with the RLS-scoped client. Targets and
 * macros come from deterministic code; the model only picks and adapts.
 */
export function buildNutritionTools(
  supabase: SupabaseClient<Database>,
  userId: string,
  timeZone?: string | null,
  /** Language of the recipe cards (the user's `language` setting). Default: English. */
  locale?: string | null
) {
  const cardLocale = isLocale(locale) ? locale : undefined
  const getDayFuelingTarget = createTool({
    id: 'getDayFuelingTarget',
    description:
      "Get the athlete's fueling plan for a day: day type (rest/easy/quality/long/strength) derived from the planned sessions, daily kcal/carb/protein/fat targets and the per-slot targets (pre/during/post/main), plus dietary preferences. Defaults to today.",
    inputSchema: z.object({
      date: z.string().optional().describe('YYYY-MM-DD; omit for today'),
    }),
    execute: async (inputData) => {
      const date = inputData.date && isIsoDate(inputData.date) ? inputData.date : undefined
      const f = await fuelingContext(supabase, userId, timeZone, date)
      return {
        date: f.date,
        dayType: f.dayType,
        daily: f.daily,
        slots: f.slots.map((s) => ({ slot: s.slot, macros: s.macros })),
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
      const f = await fuelingContext(supabase, userId, timeZone, date)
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

  return { getDayFuelingTarget, searchRecipes, saveLike }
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
      const f = await fuelingContext(supabase, userId, timeZone, date)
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
