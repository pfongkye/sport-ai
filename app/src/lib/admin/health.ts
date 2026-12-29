import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/server'

/** Read-only health data for the admin portal: weekly recommendation runs and the Strava webhook inbox. */

export const RUN_STATUSES = ['pending', 'running', 'succeeded', 'failed', 'gave_up'] as const
export type RunStatus = (typeof RUN_STATUSES)[number]

export interface RunRow {
  user_id: string
  status: RunStatus
  attempts: number
  last_error: string | null
  updated_at: string
  week_start: string
}

export interface EventRow {
  id: number
  object_type: string
  aspect_type: string
  received_at: string
  processed_at: string | null
  attempts: number
  last_error: string | null
}

export interface WeeklyHealth {
  total: number
  counts: Record<RunStatus, number>
  lastUpdateAt: string | null
  /** Failed and gave-up runs, newest first, at most `LIST_LIMIT`. */
  problems: { userId: string; status: RunStatus; attempts: number; error: string | null; at: string; weekStart: string }[]
}

export interface StravaHealth {
  total: number
  processed: number
  pending: number
  withErrors: number
  /** Age in milliseconds of the oldest event still pending. */
  oldestPendingMs: number | null
  errors: { id: number; kind: string; attempts: number; error: string; at: string }[]
}

export const LIST_LIMIT = 10
const ERROR_MAX = 200
export const WEEKLY_DAYS = 14
export const STRAVA_DAYS = 7

const clip = (s: string | null) => (s ? s.replace(/\s+/g, ' ').trim().slice(0, ERROR_MAX) : null)

export function summarizeWeekly(rows: RunRow[]): WeeklyHealth {
  const counts = Object.fromEntries(RUN_STATUSES.map((s) => [s, 0])) as Record<RunStatus, number>
  for (const r of rows) if (r.status in counts) counts[r.status]++
  const byRecent = [...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  return {
    total: rows.length,
    counts,
    lastUpdateAt: byRecent[0]?.updated_at ?? null,
    problems: byRecent
      .filter((r) => r.status === 'failed' || r.status === 'gave_up')
      .slice(0, LIST_LIMIT)
      .map((r) => ({ userId: r.user_id, status: r.status, attempts: r.attempts, error: clip(r.last_error), at: r.updated_at, weekStart: r.week_start })),
  }
}

export function summarizeStrava(rows: EventRow[], now = Date.now()): StravaHealth {
  const pending = rows.filter((r) => !r.processed_at)
  const withErrors = rows.filter((r) => !r.processed_at && r.last_error)
  const oldest = pending.reduce<number | null>((min, r) => {
    const t = Date.parse(r.received_at)
    return Number.isNaN(t) ? min : min === null || t < min ? t : min
  }, null)
  return {
    total: rows.length,
    processed: rows.length - pending.length,
    pending: pending.length,
    withErrors: withErrors.length,
    oldestPendingMs: oldest === null ? null : Math.max(0, now - oldest),
    errors: [...withErrors]
      .sort((a, b) => b.received_at.localeCompare(a.received_at))
      .slice(0, LIST_LIMIT)
      .map((r) => ({ id: r.id, kind: `${r.object_type} ${r.aspect_type}`, attempts: r.attempts, error: clip(r.last_error) ?? '', at: r.received_at })),
  }
}

export type Loaded<T> = { ok: true; data: T } | { ok: false }

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

export async function loadWeeklyHealth(): Promise<Loaded<WeeklyHealth & { emails: Record<string, string> }>> {
  try {
    const admin = await createAdminClient()
    const { data, error } = await admin
      .from('weekly_agent_runs')
      .select('user_id, status, attempts, last_error, updated_at, week_start')
      .gte('updated_at', daysAgo(WEEKLY_DAYS))
      .order('updated_at', { ascending: false })
      .limit(1000)
    if (error) return { ok: false }
    const summary = summarizeWeekly((data ?? []) as RunRow[])
    const emails: Record<string, string> = {}
    await Promise.all(
      [...new Set(summary.problems.map((p) => p.userId))].map(async (id) => {
        const { data: u } = await admin.auth.admin.getUserById(id)
        if (u?.user?.email) emails[id] = u.user.email
      })
    )
    return { ok: true, data: { ...summary, emails } }
  } catch {
    return { ok: false }
  }
}

export async function loadStravaHealth(): Promise<Loaded<StravaHealth>> {
  try {
    const admin = (await createAdminClient()) as unknown as SupabaseClient
    const { data, error } = await admin
      .from('strava_webhook_events')
      .select('id, object_type, aspect_type, received_at, processed_at, attempts, last_error')
      .gte('received_at', daysAgo(STRAVA_DAYS))
      .order('received_at', { ascending: false })
      .limit(1000)
    if (error) return { ok: false }
    return { ok: true, data: summarizeStrava((data ?? []) as EventRow[]) }
  } catch {
    return { ok: false }
  }
}
