/**
 * Persistence of the weekly recommendation runs (table `weekly_agent_runs`, migration 029).
 * Runs with the service role, so EVERY query is filtered by `user_id` explicitly: RLS does not apply.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, Json } from '@/types/database'
import { addDays, localDateInTz } from './dates'
import type { RunRow, RunStatus } from './weekly-run'

export interface Candidate {
  userId: string
  tz: string | null
  locale: string | null
  plan: { start_date: string; end_date: string }
}

export interface RunRecord extends RunRow {
  user_id: string
  week_start: string
}

export interface FinishPatch {
  status: RunStatus
  next_attempt_at: string | null
  last_error: string | null
  preview: unknown | null
}

export interface RunStore {
  listCandidates(now: Date, limit: number): Promise<Candidate[]>
  getRuns(userIds: string[], weekStarts: string[]): Promise<RunRecord[]>
  /** Creates the row when missing (ON CONFLICT DO NOTHING) and returns it. */
  ensureRun(userId: string, weekStart: string, now: Date): Promise<RunRecord | null>
  /**
   * Compare-and-set claim: moves the row to `running` and attempts+1 only if status and attempts are
   * still what `run` says. Returns the claimed row, or null when another tick got there first.
   */
  claim(run: RunRecord, now: Date): Promise<RunRecord | null>
  finish(userId: string, weekStart: string, patch: FinishPatch, now: Date): Promise<void>
}

const RUN_ID_CHUNK = 100
const RUN_COLUMNS = 'user_id, week_start, status, attempts, next_attempt_at, started_at'

export function supabaseRunStore(admin: SupabaseClient<Database>): RunStore {
  return {
    async listCandidates(now, limit) {
      // Generous UTC window; the exact local week is decided per athlete.
      const day = localDateInTz(now, 'UTC')
      const { data: plans, error } = await admin
        .from('training_plans')
        .select('user_id, start_date, end_date, created_at')
        .eq('status', 'active')
        .gte('end_date', addDays(day, -2))
        .lte('start_date', addDays(day, 8))
        .order('created_at', { ascending: false })
        .limit(limit * 25)
      if (error) throw new Error(`Failed to list plans: ${error.message}`)
      const byUser = new Map<string, { start_date: string; end_date: string }>()
      for (const p of plans ?? []) {
        if (!byUser.has(p.user_id)) byUser.set(p.user_id, p)
      }
      const ids = [...byUser.keys()]
      if (!ids.length) return []
      const { data: settings, error: sErr } = await admin
        .from('user_settings')
        .select('user_id, timezone, language')
        .in('user_id', ids)
      if (sErr) throw new Error(`Failed to read settings: ${sErr.message}`)
      const cfg = new Map((settings ?? []).map((s) => [s.user_id, s]))
      return ids.map((userId) => ({
        userId,
        tz: cfg.get(userId)?.timezone ?? null,
        locale: cfg.get(userId)?.language ?? null,
        plan: byUser.get(userId)!,
      }))
    },

    async getRuns(userIds, weekStarts) {
      if (!userIds.length) return []
      // Chunked: ids travel in the GET query string and a long list can exceed the gateway limit.
      const out: RunRecord[] = []
      for (let i = 0; i < userIds.length; i += RUN_ID_CHUNK) {
        const { data, error } = await admin
          .from('weekly_agent_runs')
          .select(RUN_COLUMNS)
          .in('user_id', userIds.slice(i, i + RUN_ID_CHUNK))
          .in('week_start', weekStarts)
        if (error) throw new Error(`Failed to read runs: ${error.message}`)
        out.push(...((data ?? []) as RunRecord[]))
      }
      return out
    },

    async ensureRun(userId, weekStart, now) {
      const { error } = await admin
        .from('weekly_agent_runs')
        .upsert(
          {
            user_id: userId,
            week_start: weekStart,
            status: 'pending',
            next_attempt_at: now.toISOString(),
          },
          { onConflict: 'user_id,week_start', ignoreDuplicates: true }
        )
      if (error) throw new Error(`Failed to create run: ${error.message}`)
      const { data, error: rErr } = await admin
        .from('weekly_agent_runs')
        .select(RUN_COLUMNS)
        .eq('user_id', userId)
        .eq('week_start', weekStart)
        .maybeSingle()
      if (rErr) throw new Error(`Failed to read run: ${rErr.message}`)
      return (data as RunRecord | null) ?? null
    },

    async claim(run, now) {
      const { data, error } = await admin
        .from('weekly_agent_runs')
        .update({
          status: 'running',
          attempts: run.attempts + 1,
          started_at: now.toISOString(),
          updated_at: now.toISOString(),
        })
        .eq('user_id', run.user_id)
        .eq('week_start', run.week_start)
        .eq('status', run.status)
        .eq('attempts', run.attempts)
        .select(RUN_COLUMNS)
      if (error) throw new Error(`Failed to claim run: ${error.message}`)
      return ((data ?? []) as RunRecord[])[0] ?? null
    },

    async finish(userId, weekStart, patch, now) {
      const { error } = await admin
        .from('weekly_agent_runs')
        .update({
          status: patch.status,
          next_attempt_at: patch.next_attempt_at,
          last_error: patch.last_error,
          ...(patch.preview != null ? { preview: patch.preview as Json } : {}),
          finished_at: now.toISOString(),
          updated_at: now.toISOString(),
        })
        .eq('user_id', userId)
        .eq('week_start', weekStart)
        .eq('status', 'running')
      if (error) throw new Error(`Failed to save run: ${error.message}`)
    },
  }
}
