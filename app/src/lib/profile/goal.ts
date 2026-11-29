import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import type { DictKey } from '@/lib/i18n/dictionaries/en'

/** Same cap generate-plan.ts applies to the goal it stores. */
export const GOAL_MAX_LENGTH = 300

export type NormalizedGoal =
  | { ok: true; goal: string | null }
  | { ok: false; key: DictKey }

/**
 * Validate a goal typed by the athlete. Whitespace is trimmed and collapsed.
 * An empty value clears the goal (`goal: null`).
 */
export function normalizeGoal(input: unknown): NormalizedGoal {
  if (typeof input !== 'string') return { ok: false, key: 'api.goalInvalid' }
  const goal = input.replace(/\s+/g, ' ').trim()
  if (goal.length > GOAL_MAX_LENGTH) return { ok: false, key: 'api.goalTooLong' }
  return { ok: true, goal: goal || null }
}

export type SetGoalResult =
  | { ok: true; goal: string | null }
  | { ok: false; status: 404 | 500; key: DictKey }

/**
 * Save the goal on the athlete's own profile row (`profiles.primary_goal`, the single
 * source of truth for the dashboard goal). No migration: the column exists since 002.
 */
export async function setPrimaryGoal(
  supabase: SupabaseClient<Database>,
  userId: string,
  goal: string | null
): Promise<SetGoalResult> {
  const { data, error } = await supabase
    .from('profiles')
    .update({ primary_goal: goal })
    .eq('id', userId)
    .select('id')
  if (error) return { ok: false, status: 500, key: 'api.goalSaveFailed' }
  if (!data || data.length === 0) return { ok: false, status: 404, key: 'api.goalNotFound' }
  return { ok: true, goal }
}
