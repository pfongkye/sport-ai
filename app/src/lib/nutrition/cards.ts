import { z } from 'zod'
import type { Recipe } from '@/types/database'
import type { NutritionDayType, RecipeMealSlot } from './types'

export const macrosSchema = z.object({
  kcal: z.number(),
  protein_g: z.number(),
  carbs_g: z.number(),
  fat_g: z.number(),
})

/** Structured recipe card returned to the coach (and later rendered as a chat carousel). */
export const recipeCardSchema = z.object({
  id: z.string(),
  title: z.string(),
  emoji: z.string().nullable(),
  slot: z.enum(['pre', 'during', 'post', 'main']),
  macros: macrosSchema,
  /** English one-liner (what the coach reads). The app renders `whyParts` in the user's language. */
  why: z.string(),
  /** Structured reason, so the client can translate it. */
  whyParts: z
    .object({
      dayType: z.enum(['rest', 'easy', 'quality', 'long', 'strength']),
      slot: z.enum(['pre', 'during', 'post', 'main']),
      likes: z.number(),
      liked: z.boolean(),
      exploratory: z.boolean(),
    })
    .optional(),
  /** True once the recipe has a generated image (the app loads it from /api/nutrition/image/[id]). */
  hasImage: z.boolean().optional(),
  /** True while the title is still in the recipe's base language and a translation is being prepared. */
  translationPending: z.boolean().optional(),
  /** Ingredients the athlete said they do not have (only when availableIngredients was given). */
  missingIngredients: z.array(z.string()).optional(),
})
export type RecipeCard = z.infer<typeof recipeCardSchema>

export const askNutritionistResultSchema = z.object({
  dayType: z.enum(['rest', 'easy', 'quality', 'long', 'strength']),
  cards: z.array(recipeCardSchema),
  /** Short adaptation note from the NutritionAgent, or null when it is unavailable. */
  note: z.string().nullable(),
})
export type AskNutritionistResult = z.infer<typeof askNutritionistResultSchema>

const SLOT_WHY: Record<RecipeMealSlot, string> = {
  pre: 'fuels the session ahead',
  during: 'easy carbs to keep going mid-session',
  post: 'helps recovery after the session',
  main: 'a balanced meal for the day',
}
const DAY_WHY: Record<NutritionDayType, string> = {
  rest: 'a rest day',
  easy: 'an easy day',
  quality: 'a quality session day',
  long: 'a long session day',
  strength: 'a strength day',
}

export interface WhyParts {
  dayType: NutritionDayType
  slot: RecipeMealSlot
  likes: number
  liked: boolean
  exploratory?: boolean
}

/** Deterministic one-line reason; the model may rephrase it but never invents the numbers. */
export function whyLine(opts: WhyParts): string {
  const parts = [`${SLOT_WHY[opts.slot]} on ${DAY_WHY[opts.dayType]}`]
  if (opts.liked) parts.push('you liked it before')
  else if (opts.likes > 0) parts.push(`liked by ${opts.likes} ${opts.likes === 1 ? 'athlete' : 'athletes'}`)
  if (opts.exploratory) parts.push('something new to try')
  const text = parts.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export function toCard(
  recipe: Pick<Recipe, 'id' | 'title' | 'emoji' | 'meal_slot' | 'macros'> & { image_path?: string | null },
  why: string,
  missingIngredients?: string[],
  whyParts?: WhyParts,
  translationPending?: boolean
): RecipeCard {
  return {
    id: recipe.id,
    title: recipe.title,
    emoji: recipe.emoji,
    slot: recipe.meal_slot,
    macros: recipe.macros,
    why,
    ...(whyParts ? { whyParts: { ...whyParts, exploratory: !!whyParts.exploratory } } : {}),
    hasImage: !!recipe.image_path,
    ...(translationPending ? { translationPending: true } : {}),
    ...(missingIngredients ? { missingIngredients } : {}),
  }
}
