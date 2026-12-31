import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { METRIC_BOUNDS } from './validate'

/**
 * Highest max HR seen in the athlete's activities over the last 12 months (Req 2.2).
 *
 * It is a SUGGESTION, never the current value: wrist sensors produce spikes, so the athlete
 * accepts it before it is stored (with source `activity_observed`). Values outside the hard
 * bounds of Req 2.6 (120-230 bpm) are ignored, since the athlete could not store them anyway.
 */
export interface ObservedMaxHr {
  bpm: number
  activityId: string
  /** `started_at` of the activity, ISO timestamp. */
  observedAt: string
  /** First day of the 12-month window, `YYYY-MM-DD`. */
  windowStart: string
}

export interface ActivityHrSample {
  id: string
  started_at: string
  max_hr_bpm: number | null
}

/** `asOf` minus 12 months, `YYYY-MM-DD`. 29 February maps to 28 February. */
export function observedWindowStart(asOf: string): string {
  const [y, m, d] = asOf.split('-').map(Number)
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate()
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

/**
 * Pure: picks the highest in-bounds max HR from activities started in [windowStart, asOf].
 * Ties keep the most recent activity. Returns null when there is none.
 */
export function pickObservedMaxHr(
  activities: ActivityHrSample[],
  asOf: string
): ObservedMaxHr | null {
  const windowStart = observedWindowStart(asOf)
  const { min, max } = METRIC_BOUNDS.max_hr
  let best: ActivityHrSample | null = null
  for (const a of activities) {
    const bpm = a.max_hr_bpm
    if (typeof bpm !== 'number' || !Number.isFinite(bpm) || bpm < min || bpm > max) continue
    const day = a.started_at.slice(0, 10)
    if (day < windowStart || day > asOf) continue
    if (
      !best ||
      bpm > (best.max_hr_bpm as number) ||
      (bpm === best.max_hr_bpm && a.started_at > best.started_at)
    )
      best = a
  }
  if (!best) return null
  return {
    bpm: best.max_hr_bpm as number,
    activityId: best.id,
    observedAt: best.started_at,
    windowStart,
  }
}

/**
 * Loads the athlete's activities of the last 12 months (id, start, max HR only) and picks the
 * highest. The numeric filtering is done in `pickObservedMaxHr` so it is unit tested.
 * A query error gives null: a missing suggestion never blocks the page.
 */
export async function loadObservedMaxHr(
  supabase: SupabaseClient<Database>,
  userId: string,
  asOf: string
): Promise<ObservedMaxHr | null> {
  const { data, error } = await supabase
    .from('activities')
    .select('id, started_at, max_hr_bpm')
    .eq('user_id', userId)
    .gte('started_at', observedWindowStart(asOf))
  if (error || !data) return null
  return pickObservedMaxHr(data as ActivityHrSample[], asOf)
}
