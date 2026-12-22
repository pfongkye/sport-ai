import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { Database, MealType, NutritionLog, NutritionLogSource } from '@/types/database'
import { computeMealItems, sanitizeLabel, sumMacros, type MealItem } from './food-composition'

type Client = SupabaseClient<Database>

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack', 'pre-workout', 'post-workout'] as const

/** Model analyses one user may start per UTC day when NUTRITION_ANALYZE_DAILY_CAP is not set. */
export const DEFAULT_ANALYZE_DAILY_CAP = 30

export function analyzeDailyCap(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.NUTRITION_ANALYZE_DAILY_CAP)
  return Number.isInteger(n) && n >= 0 && env.NUTRITION_ANALYZE_DAILY_CAP?.trim() ? n : DEFAULT_ANALYZE_DAILY_CAP
}

/**
 * Atomically counts this analysis against the user's daily cap. Returns false (and records nothing) when the
 * cap is reached. Attempts count whether or not the model succeeds, since the model call is the cost.
 */
export async function claimAnalysis(
  supabase: Client,
  userId: string,
  now: Date = new Date(),
  cap: number = analyzeDailyCap()
): Promise<boolean> {
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString()
  // One SQL function counts and inserts under a per-user lock, so concurrent requests cannot all pass.
  const { data, error } = await supabase.rpc('claim_nutrition_analysis', {
    p_user_id: userId,
    p_cap: cap,
    p_day_start: dayStart,
  })
  if (error) throw error
  return data === true
}

/**
 * What the client may send when confirming a meal. Only name, grams and confidence are read: any
 * `macros`, `kcal` or `food_id` the client adds is stripped by the schema and recomputed here.
 */
export const confirmItemSchema = z.object({
  name: z.string().trim().min(1).max(80),
  grams: z.number().min(1).max(5000),
  confidence: z.number().min(0).max(1).optional(),
  /** Display text only (never matched, never used for macros). Sanitized; a bad or empty one is dropped. */
  label: z.unknown().transform(sanitizeLabel).optional(),
})
export const confirmBodySchema = z.object({
  items: z.array(confirmItemSchema).min(1).max(20),
  meal_type: z.enum(MEAL_TYPES).nullish(),
  date: z.string().optional(),
  source: z.enum(['text', 'photo']).optional(),
  notes: z.string().trim().max(500).optional(),
})
export type ConfirmBody = z.infer<typeof confirmBodySchema>

export interface SaveMealParams {
  items: Array<{ name: string; grams: number; confidence?: number; label?: string }>
  mealType?: MealType | null
  localDate: string
  source?: NutritionLogSource
  notes?: string | null
}

/**
 * Recomputes macros server-side and stores a CONFIRMED meal. The photo is never stored
 * (photo_url stays null). Returns the saved log and the computed items.
 */
export async function saveMealLog(
  supabase: Client,
  userId: string,
  p: SaveMealParams,
  now: Date = new Date()
): Promise<{ log: NutritionLog; items: MealItem[] }> {
  const items = await computeMealItems(p.items.map(({ name, grams, confidence, label }) => ({ name, grams, confidence, label })))
  const totals = sumMacros(items)
  const { unmatched, ...macros } = totals
  void unmatched
  const { data, error } = await supabase
    .from('nutrition_logs')
    .insert({
      user_id: userId,
      logged_at: now.toISOString(),
      local_date: p.localDate,
      meal_type: p.mealType ?? null,
      source: p.source ?? 'text',
      status: 'confirmed',
      photo_url: null,
      user_corrected: p.items.map(({ name, grams }) => ({ name, grams })),
      items,
      macros,
      notes: p.notes ?? null,
    })
    .select('*')
    .single()
  if (error) throw error
  return { log: data as NutritionLog, items }
}

/** Deletes one of the user's logs. False when it does not exist (or belongs to someone else). */
export async function deleteMealLog(supabase: Client, userId: string, id: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('nutrition_logs')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)
    .select('id')
  if (error) throw error
  return ((data ?? []) as unknown[]).length > 0
}
