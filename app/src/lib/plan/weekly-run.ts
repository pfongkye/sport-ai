/**
 * Pure scheduling rules of the weekly recommendation run (no I/O).
 *
 * A week's run becomes due on Monday 05:00 in the athlete's time zone and stays catchable until the
 * week ends (Sunday night, local). The hourly tick that calls the cron route is also the catch-up
 * (the app may have been down at 05:00) and the retry clock: run state lives in the database.
 */
import { addDays, dayBoundsEpoch, localDateInTz, mondayOf } from './dates'
import { isValidTimeZone } from './timezone'

/** Local hour of Monday when the run becomes due. */
export const RUN_START_HOUR = 5
/** First run plus 3 retries. */
export const MAX_ATTEMPTS = 4
/** Wait before retry 2, 3 and 4 (after failed attempt 1, 2, 3). */
export const BACKOFF_MS = [15 * 60_000, 60 * 60_000, 4 * 60 * 60_000] as const
/** A `running` row older than this is a crashed run and can be claimed again. */
export const LEASE_MS = 10 * 60_000

export type RunStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'gave_up'

export interface RunRow {
  status: RunStatus
  attempts: number
  next_attempt_at: string | null
  started_at: string | null
}

export function athleteZone(tz: string | null | undefined): string {
  return isValidTimeZone(tz) ? tz : 'UTC'
}

/** Monday of the athlete's current local week. */
export function currentWeekStart(now: Date, tz: string | null | undefined): string {
  return mondayOf(localDateInTz(now, athleteZone(tz)))
}

/** Instant (epoch ms) when the run of `weekStart` becomes due: Monday 05:00 local. */
export function runStartMs(weekStart: string, tz: string | null | undefined): number {
  return (dayBoundsEpoch(weekStart, athleteZone(tz))[0] + RUN_START_HOUR * 3600) * 1000
}

/** True from Monday 05:00 local until the end of Sunday local (the current week only). */
export function isDue(now: Date, tz: string | null | undefined): boolean {
  return now.getTime() >= runStartMs(currentWeekStart(now, tz), tz)
}

/** Next attempt time after `attempts` failed attempts, or null when no retry is left. */
export function nextAttemptAt(attempts: number, now: Date): Date | null {
  if (attempts < 1 || attempts >= MAX_ATTEMPTS) return null
  return new Date(now.getTime() + BACKOFF_MS[attempts - 1])
}

/** The plan covers at least one day of the week (both dates inclusive, YYYY-MM-DD). */
export function planCoversWeek(plan: { start_date: string; end_date: string }, weekStart: string) {
  return plan.start_date <= addDays(weekStart, 6) && plan.end_date >= weekStart
}

/** Rows that still need a run: not succeeded and not given up. */
export function isOpen(row: Pick<RunRow, 'status'>): boolean {
  return row.status !== 'succeeded' && row.status !== 'gave_up'
}

/** A crashed run (lease expired) that already used every attempt: never rerun the agent. */
export function isStaleAtCap(row: RunRow, now: Date): boolean {
  return (
    row.status === 'running' &&
    row.attempts >= MAX_ATTEMPTS &&
    !!row.started_at &&
    Date.parse(row.started_at) <= now.getTime() - LEASE_MS
  )
}

/** Whether a tick may start (or restart) this row now. */
export function isClaimable(row: RunRow, now: Date): boolean {
  const t = now.getTime()
  if (row.status === 'running') {
    if (row.attempts >= MAX_ATTEMPTS) return false
    return !!row.started_at && Date.parse(row.started_at) <= t - LEASE_MS
  }
  if (row.status !== 'pending' && row.status !== 'failed') return false
  if (row.attempts >= MAX_ATTEMPTS) return false
  return !row.next_attempt_at || Date.parse(row.next_attempt_at) <= t
}
