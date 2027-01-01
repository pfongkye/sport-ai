import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  AthleteGender,
  Database,
  PlannedSession,
  Recipe,
  RecipeMealSlot,
  RecipeSuggestion,
} from '@/types/database'
import { stripHrTargetNote } from '@/lib/plan/scrub-max-hr'
import { DEFAULT_PREFERENCES, type DietaryPreferences } from '@/lib/nutrition/types'

/**
 * Shared READ-ONLY queries for nutrition. Pass an RLS-scoped client (the
 * signed-in user's), never the admin client, so row visibility stays enforced
 * by the database. Used by the nutrition tools today and meant to be reused by
 * a future data analyst agent.
 */
type Client = SupabaseClient<Database>

export type SessionForDay = Pick<
  PlannedSession,
  | 'id'
  | 'scheduled_date'
  | 'sport_type'
  | 'session_type'
  | 'target_duration_s'
  | 'target_distance_m'
  | 'target_hr_zone'
  | 'status'
  | 'description'
>

export async function plannedSessionsForDate(
  supabase: Client,
  userId: string,
  date: string
): Promise<SessionForDay[]> {
  const { data, error } = await supabase
    .from('planned_sessions')
    .select(
      'id, scheduled_date, sport_type, session_type, target_duration_s, target_distance_m, target_hr_zone, status, description'
    )
    .eq('user_id', userId)
    .eq('scheduled_date', date)
  if (error) throw error
  return ((data ?? []) as SessionForDay[]).map((r) => ({ ...r, description: stripHrTargetNote(r.description) }))
}

/** Recipes the caller may see (global, shared and own private; enforced by RLS). */
export async function recipeCandidates(
  supabase: Client,
  opts: { slot?: RecipeMealSlot; limit?: number } = {}
): Promise<Recipe[]> {
  let q = supabase.from('recipes').select('*')
  if (opts.slot) q = q.eq('meal_slot', opts.slot)
  const { data, error } = await q.limit(opts.limit ?? 500)
  if (error) throw error
  return (data ?? []) as Recipe[]
}

/** Total likes per recipe id across all users (aggregate only, via the recipe_like_counts RPC). */
export async function recipeLikeCounts(
  supabase: Client,
  recipeIds: string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (recipeIds.length === 0) return counts
  const { data, error } = await supabase.rpc('recipe_like_counts', { recipe_ids: recipeIds })
  if (error) throw error
  for (const row of (data ?? []) as Array<{ recipe_id: string; like_count: number | string }>) {
    counts.set(row.recipe_id, Number(row.like_count))
  }
  return counts
}

export async function likedRecipeIds(supabase: Client, userId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from('recipe_likes')
    .select('recipe_id')
    .eq('user_id', userId)
  if (error) throw error
  return new Set(((data ?? []) as Array<{ recipe_id: string }>).map((r) => r.recipe_id))
}

export async function recentSuggestions(
  supabase: Client,
  userId: string,
  sinceDate: string
): Promise<RecipeSuggestion[]> {
  const { data, error } = await supabase
    .from('recipe_suggestions')
    .select('*')
    .eq('user_id', userId)
    .gte('suggested_date', sinceDate)
    .order('suggested_date', { ascending: false })
  if (error) throw error
  return (data ?? []) as RecipeSuggestion[]
}

/** Turn suggestion history into the ranking inputs (days since last shown, skipped ids). */
export function suggestionSignals(
  history: ReadonlyArray<Pick<RecipeSuggestion, 'recipe_id' | 'suggested_date' | 'action'>>,
  today: string
): { daysSinceSuggested: Map<string, number>; skippedIds: Set<string> } {
  const daysSinceSuggested = new Map<string, number>()
  const skippedIds = new Set<string>()
  const t = Date.parse(`${today}T00:00:00Z`)
  for (const h of history) {
    const days = Math.max(
      0,
      Math.round((t - Date.parse(`${h.suggested_date}T00:00:00Z`)) / 86_400_000)
    )
    const prev = daysSinceSuggested.get(h.recipe_id)
    if (prev === undefined || days < prev) daysSinceSuggested.set(h.recipe_id, days)
    if (h.action === 'skipped') skippedIds.add(h.recipe_id)
  }
  return { daysSinceSuggested, skippedIds }
}

export async function userNutritionPreferences(
  supabase: Client,
  userId: string
): Promise<DietaryPreferences> {
  const { data, error } = await supabase
    .from('user_nutrition_preferences')
    .select('diet, allergies, dislikes, cuisines')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  if (!data) return { ...DEFAULT_PREFERENCES }
  return {
    diet: data.diet ?? DEFAULT_PREFERENCES.diet,
    allergies: data.allergies ?? [],
    dislikes: data.dislikes ?? [],
    cuisines: data.cuisines ?? [],
  }
}

/** Profile fields behind the population weight estimate. Read only when no weight is entered. */
export async function userEstimateInputs(
  supabase: Client,
  userId: string
): Promise<{ height_cm: number | null; date_of_birth: string | null; gender: AthleteGender | null }> {
  const { data, error } = await supabase
    .from('profiles')
    .select('height_cm, date_of_birth, gender')
    .eq('id', userId)
    .maybeSingle()
  if (error) throw error
  const row = (data ?? {}) as { height_cm?: number | null; date_of_birth?: string | null; gender?: AthleteGender | null }
  return {
    height_cm: row.height_cm ?? null,
    date_of_birth: row.date_of_birth ?? null,
    gender: row.gender ?? null,
  }
}

export async function userWeightKg(supabase: Client, userId: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('weight_kg')
    .eq('id', userId)
    .maybeSingle()
  if (error) throw error
  return (data?.weight_kg as number | null | undefined) ?? null
}
