import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/database'

/**
 * The stored max HR is health data (`athlete_metrics`, kept only under the `health_data` consent).
 * New plans no longer write it into the plan: session text carries no bpm range (the plan page
 * computes it when it renders) and the recap snapshot keeps the source of the max HR, not the
 * value (`toStoredRecap`). Rows written before this change still hold the value in two places,
 * and this file removes it from both:
 *
 * - `planned_sessions.description`: "Target HR 114-133 bpm (zone 2, from max HR 190)."
 * - `training_plans.recap.maxHr.bpm`, when the max HR source is not the formula.
 *
 * `scrubStoredMaxHr` runs when the athlete deletes a max HR value, deletes all metrics, or
 * withdraws the `health_data` or `ai_share` consent. `stripHrTargetNote` is the same cleanup on
 * the read side, so an old row that was not scrubbed yet never reaches a screen or an AI prompt.
 */

/** "Target HR 114-133 bpm (zone 2, from max HR 190)." as `applyRecapTargets` wrote it before. */
const HR_TARGET_NOTE = /\s*Target HR \d+-\d+ bpm \(zone \d, from max HR \d+\)\./g

/** `text` without the stored-max-HR note; null when nothing else is left. Other text is kept as written. */
export function stripHrTargetNote(text: string | null | undefined): string | null {
  if (text == null) return null
  const stripped = text.replace(HR_TARGET_NOTE, '').trim()
  return stripped === text.trim() ? text : stripped || null
}

export interface ScrubCounts {
  /** Planned sessions whose description was rewritten. */
  sessions: number
  /** Plans whose recap lost the stored max HR value. */
  plans: number
}

export type ScrubResult = { ok: true; counts: ScrubCounts } | { ok: false; code: string | null }

/** A recap snapshot that still holds a stored (non-formula) max HR value. */
function holdsStoredValue(recap: unknown): recap is { maxHr: { bpm: number; source: string } } & Record<string, unknown> {
  if (!recap || typeof recap !== 'object') return false
  const m = (recap as { maxHr?: { bpm?: unknown; source?: unknown } | null }).maxHr
  return !!m && typeof m.bpm === 'number' && m.source !== 'formula'
}

/**
 * Remove the stored max HR from the athlete's plan text and recap snapshots. Idempotent, scoped to
 * `userId` on every read and write, and safe with the athlete's own client (RLS) or the service
 * role. Rows of other athletes are never selected. Logs nothing by itself: the caller logs counts.
 * Errors return the Postgres code, never a value.
 */
export async function scrubStoredMaxHr(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<ScrubResult> {
  const counts: ScrubCounts = { sessions: 0, plans: 0 }

  const sessions = await supabase
    .from('planned_sessions')
    .select('id, description')
    .eq('user_id', userId)
  if (sessions.error) return { ok: false, code: sessions.error.code ?? null }
  for (const row of sessions.data ?? []) {
    const next = stripHrTargetNote(row.description)
    if (next === row.description) continue
    const { error } = await supabase
      .from('planned_sessions')
      .update({ description: next })
      .eq('user_id', userId)
      .eq('id', row.id)
    if (error) return { ok: false, code: error.code ?? null }
    counts.sessions += 1
  }

  const plans = await supabase.from('training_plans').select('id, recap').eq('user_id', userId)
  if (plans.error) return { ok: false, code: plans.error.code ?? null }
  for (const row of plans.data ?? []) {
    if (!holdsStoredValue(row.recap)) continue
    const recap = { ...row.recap, maxHr: { bpm: null, source: row.recap.maxHr.source } }
    const { error } = await supabase
      .from('training_plans')
      .update({ recap: recap as unknown as Json })
      .eq('user_id', userId)
      .eq('id', row.id)
    if (error) return { ok: false, code: error.code ?? null }
    counts.plans += 1
  }

  return { ok: true, counts }
}
