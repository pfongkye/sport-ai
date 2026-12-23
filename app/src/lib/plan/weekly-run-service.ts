/**
 * Weekly recommendation run, called by the cron route on every tick (hourly).
 *
 * For each athlete with an active plan whose week is due (Monday 05:00 local, catchable until the
 * week ends), it creates the run row, claims it with a compare-and-set so two ticks never run the
 * same athlete twice, asks the habits agent for a replan PREVIEW and stores it. It never applies
 * anything and writes no check-in. A failed attempt is retried by later ticks after 15 min, 1 h and
 * 4 h (4 attempts in total), then the deterministic fallback preview is stored (`gave_up`).
 * State lives in the database, so downtime of the app only delays a run to the next tick.
 *
 * Service role: there is no RLS here, every query carries the athlete's `user_id`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { createAdminClient } from '@/lib/supabase/server'
import { isAiConfigured, modelForRole, resolveUserAISettings } from '@/lib/ai/provider'
import { agentProposer, buildHabitsAgent } from '@/lib/ai/agents/habits'
import { previewReplan, type ReplanPreview, type ReplanProposer } from './replan'
import { supabaseRunStore, type Candidate, type RunRecord, type RunStore } from './weekly-run-store'
import {
  MAX_ATTEMPTS,
  currentWeekStart,
  isClaimable,
  isStaleAtCap,
  isDue,
  nextAttemptAt,
  planCoversWeek,
} from './weekly-run'

export interface WeeklyRunSummary {
  processed: number
  succeeded: number
  failed: number
  gaveUp: number
  skipped: number
}

export interface WeeklyRunDeps {
  now?: Date
  store?: RunStore
  /** Builds the preview. `propose` null means the deterministic fallback. */
  preview?: (
    c: Candidate,
    weekStart: string,
    propose: ReplanProposer | null,
    now: Date
  ) => Promise<ReplanPreview>
  /** null = AI not configured for this athlete. Throws when the setup is broken. */
  buildProposer?: (userId: string, tz: string | null) => Promise<ReplanProposer | null>
  maxAthletes?: number
  /** Stop starting new athletes after this many ms (the request has a hard limit). */
  budgetMs?: number
}

const MAX_ATHLETES = 20
const BUDGET_MS = 240_000

async function defaultBuildProposer(
  admin: SupabaseClient<Database>,
  userId: string,
  tz: string | null
): Promise<ReplanProposer | null> {
  const { settings, userApiKey } = await resolveUserAISettings(userId)
  const { provider } = modelForRole(settings, 'habits')
  if (!isAiConfigured(provider, userApiKey)) return null
  return agentProposer(
    buildHabitsAgent({ supabase: admin, userId, settings, userApiKey, timeZone: tz })
  )
}

const errorText = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).slice(0, 500) || 'Unknown error'

export async function runWeeklyHabits(deps: WeeklyRunDeps = {}): Promise<WeeklyRunSummary> {
  const now = deps.now ?? new Date()
  const summary: WeeklyRunSummary = { processed: 0, succeeded: 0, failed: 0, gaveUp: 0, skipped: 0 }
  const needsAdmin = !deps.store || !deps.preview || !deps.buildProposer
  const admin = needsAdmin ? await createAdminClient() : null
  const store = deps.store ?? supabaseRunStore(admin!)
  const preview =
    deps.preview ??
    ((c, weekStart, propose, at) =>
      previewReplan(
        admin!,
        c.userId,
        { weekStart },
        {
          propose,
          locale: c.locale,
          now: at,
          cookieTz: null,
          failOnProposerError: true,
        }
      ))
  const buildProposer = deps.buildProposer ?? ((u, tz) => defaultBuildProposer(admin!, u, tz))
  const maxAthletes = deps.maxAthletes ?? MAX_ATHLETES
  const deadline = Date.now() + (deps.budgetMs ?? BUDGET_MS)

  const due = (await store.listCandidates(now, maxAthletes))
    .map((c) => ({ c, weekStart: currentWeekStart(now, c.tz) }))
    .filter(({ c, weekStart }) => isDue(now, c.tz) && planCoversWeek(c.plan, weekStart))
  if (!due.length) return summary

  const existing = await store.getRuns(
    due.map((d) => d.c.userId),
    [...new Set(due.map((d) => d.weekStart))]
  )
  const key = (u: string, w: string) => `${u}|${w}`
  const byKey = new Map(existing.map((r) => [key(r.user_id, r.week_start), r]))

  for (const { c, weekStart } of due) {
    if (summary.processed >= maxAthletes || Date.now() > deadline) break
    let run: RunRecord | null | undefined = byKey.get(key(c.userId, weekStart))
    if (run && isStaleAtCap(run, now)) {
      // Crashed on the last attempt: do not call the agent again, store the fallback and stop.
      try {
        await giveUp(
          c,
          weekStart,
          'Run interrupted on the last attempt',
          now,
          { store, preview },
          summary
        )
      } catch (err) {
        console.error('[weekly-habits] give-up failed', c.userId, errorText(err))
        summary.skipped++
      }
      continue
    }
    if (run && !isClaimable(run, now)) {
      summary.skipped++
      continue
    }
    try {
      run ??= await store.ensureRun(c.userId, weekStart, now)
      const claimed = run && isClaimable(run, now) ? await store.claim(run, now) : null
      if (!claimed) {
        summary.skipped++
        continue
      }
      summary.processed++
      await execute(c, weekStart, claimed.attempts, now, { store, preview, buildProposer }, summary)
    } catch (err) {
      // Store failure for this athlete: leave the row, the next tick retries. Keep going.
      console.error('[weekly-habits] athlete skipped', c.userId, errorText(err))
      summary.skipped++
    }
  }
  return summary
}

async function execute(
  c: Candidate,
  weekStart: string,
  attempt: number,
  now: Date,
  d: Required<Pick<WeeklyRunDeps, 'store' | 'preview' | 'buildProposer'>>,
  summary: WeeklyRunSummary
) {
  try {
    const propose = await d.buildProposer(c.userId, c.tz)
    const result = await d.preview(c, weekStart, propose, now)
    await d.store.finish(
      c.userId,
      weekStart,
      { status: 'succeeded', next_attempt_at: null, last_error: null, preview: result },
      new Date()
    )
    summary.succeeded++
    return
  } catch (err) {
    const message = errorText(err)
    const retryAt = nextAttemptAt(attempt, now)
    if (attempt < MAX_ATTEMPTS && retryAt) {
      await d.store.finish(
        c.userId,
        weekStart,
        {
          status: 'failed',
          next_attempt_at: retryAt.toISOString(),
          last_error: message,
          preview: null,
        },
        new Date()
      )
      summary.failed++
      return
    }
    await giveUp(c, weekStart, message, now, d, summary)
  }
}

async function giveUp(
  c: Candidate,
  weekStart: string,
  message: string,
  now: Date,
  d: Required<Pick<WeeklyRunDeps, 'store' | 'preview'>>,
  summary: WeeklyRunSummary
) {
  // Store the deterministic suggestions so the athlete still gets something.
  let fallback: ReplanPreview | null = null
  try {
    fallback = await d.preview(c, weekStart, null, now)
  } catch (fbErr) {
    console.error('[weekly-habits] fallback preview failed', errorText(fbErr))
  }
  await d.store.finish(
    c.userId,
    weekStart,
    { status: 'gave_up', next_attempt_at: null, last_error: message, preview: fallback },
    new Date()
  )
  summary.gaveUp++
}
