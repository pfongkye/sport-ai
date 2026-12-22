import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeFakeSupabase } from './__fixtures__/fake-supabase'
import { previewReplan, type ReplanPreview, type ReplanProposer } from './replan'
import { runWeeklyHabits, type WeeklyRunDeps } from './weekly-run-service'
import type { Candidate, FinishPatch, RunRecord, RunStore } from './weekly-run-store'
import { clearWeatherCache, setWeatherProvider } from '@/lib/weather'

vi.mock('@/lib/supabase/server', () => ({ createAdminClient: vi.fn() }))
vi.mock('@/lib/ai/provider', () => ({
  isAiConfigured: vi.fn(),
  modelForRole: vi.fn(),
  resolveUserAISettings: vi.fn(),
}))
vi.mock('@/lib/ai/agents/habits', () => ({ agentProposer: vi.fn(), buildHabitsAgent: vi.fn() }))

const WEEK = '2026-10-12'
const MON_05 = new Date('2026-10-12T05:00:00Z')
const WED = new Date('2026-10-14T09:00:00Z')

const cand = (userId = 'u1', over: Partial<Candidate> = {}): Candidate => ({
  userId,
  tz: 'UTC',
  locale: 'en',
  plan: { start_date: '2026-10-01', end_date: '2026-12-01' },
  ...over,
})

/** In-memory store with the same compare-and-set claim as the SQL one. */
function memoryStore(candidates: Candidate[]) {
  const rows = new Map<string, RunRecord & { preview?: unknown; last_error?: string | null }>()
  const k = (u: string, w: string) => `${u}|${w}`
  const store: RunStore = {
    listCandidates: async () => candidates,
    getRuns: async (users, weeks) =>
      [...rows.values()].filter((r) => users.includes(r.user_id) && weeks.includes(r.week_start)),
    ensureRun: async (u, w, now) => {
      if (!rows.has(k(u, w)))
        rows.set(k(u, w), {
          user_id: u,
          week_start: w,
          status: 'pending',
          attempts: 0,
          next_attempt_at: now.toISOString(),
          started_at: null,
        })
      return { ...rows.get(k(u, w))! }
    },
    claim: async (run, now) => {
      await Promise.resolve()
      const cur = rows.get(k(run.user_id, run.week_start))
      if (!cur || cur.status !== run.status || cur.attempts !== run.attempts) return null
      cur.status = 'running'
      cur.attempts++
      cur.started_at = now.toISOString()
      return { ...cur }
    },
    finish: async (u, w, patch: FinishPatch) => {
      const cur = rows.get(k(u, w))!
      if (cur.status !== 'running') return
      cur.status = patch.status
      cur.next_attempt_at = patch.next_attempt_at
      cur.last_error = patch.last_error
      if (patch.preview != null) cur.preview = patch.preview
    },
  }
  return { store, rows }
}

const fakePreview = (source: 'ai' | 'fallback'): ReplanPreview =>
  ({ weekStart: WEEK, source, changes: [], rejected: [] }) as unknown as ReplanPreview

function deps(store: RunStore, over: Partial<WeeklyRunDeps> = {}): WeeklyRunDeps {
  return {
    store,
    now: MON_05,
    buildProposer: async () => (async () => ({ summary: null, items: [] })) as ReplanProposer,
    preview: async (_c, _w, propose) => fakePreview(propose ? 'ai' : 'fallback'),
    ...over,
  }
}

afterEach(() => {
  setWeatherProvider(null)
  clearWeatherCache()
})

describe('runWeeklyHabits', () => {
  it('runs a due athlete once and stores the preview', async () => {
    const { store, rows } = memoryStore([cand()])
    const s = await runWeeklyHabits(deps(store))
    expect(s).toEqual({ processed: 1, succeeded: 1, failed: 0, gaveUp: 0, skipped: 0 })
    const row = rows.get(`u1|${WEEK}`)!
    expect(row).toMatchObject({ status: 'succeeded', attempts: 1 })
    expect(row.preview).toMatchObject({ source: 'ai' })
    // Next hourly tick does nothing.
    const again = await runWeeklyHabits(deps(store, { now: new Date('2026-10-12T06:05:00Z') }))
    expect(again).toMatchObject({ processed: 0, succeeded: 0 })
  })

  it('does nothing before Monday 05:00 local or when the plan misses the week', async () => {
    const early = memoryStore([cand()])
    expect(await runWeeklyHabits(deps(early.store, { now: new Date('2026-10-12T04:00:00Z') }))).toMatchObject({
      processed: 0,
    })
    expect(early.rows.size).toBe(0)
    const old = memoryStore([cand('u1', { plan: { start_date: '2026-08-01', end_date: '2026-10-04' } })])
    await runWeeklyHabits(deps(old.store))
    expect(old.rows.size).toBe(0)
  })

  it('is idempotent: two concurrent ticks run the athlete once', async () => {
    const { store, rows } = memoryStore([cand()])
    const preview = vi.fn(async () => fakePreview('ai'))
    const [a, b] = await Promise.all([
      runWeeklyHabits(deps(store, { preview })),
      runWeeklyHabits(deps(store, { preview })),
    ])
    expect(preview).toHaveBeenCalledTimes(1)
    expect(a.succeeded + b.succeeded).toBe(1)
    expect(a.skipped + b.skipped).toBe(1)
    expect(rows.get(`u1|${WEEK}`)!.attempts).toBe(1)
  })

  it('succeeds with the fallback preview when no AI is configured', async () => {
    const { store, rows } = memoryStore([cand()])
    const s = await runWeeklyHabits(deps(store, { buildProposer: async () => null }))
    expect(s.succeeded).toBe(1)
    expect(rows.get(`u1|${WEEK}`)!.preview).toMatchObject({ source: 'fallback' })
  })

  it('retries after 15 min, 1 h and 4 h, then gives up with the fallback preview', async () => {
    const { store, rows } = memoryStore([cand()])
    const preview = vi.fn(async (_c: Candidate, _w: string, propose: ReplanProposer | null) => {
      if (propose) throw new Error('model down')
      return fakePreview('fallback')
    })
    const tick = (iso: string) => runWeeklyHabits(deps(store, { preview, now: new Date(iso) }))
    const row = () => rows.get(`u1|${WEEK}`)!

    expect(await tick('2026-10-12T05:00:00Z')).toMatchObject({ failed: 1 })
    expect(row()).toMatchObject({ status: 'failed', attempts: 1, last_error: 'model down' })
    expect(row().next_attempt_at).toBe('2026-10-12T05:15:00.000Z')

    // Too early: nothing happens.
    expect(await tick('2026-10-12T05:10:00Z')).toMatchObject({ processed: 0, skipped: 1 })

    expect(await tick('2026-10-12T05:15:00Z')).toMatchObject({ failed: 1 })
    expect(row().next_attempt_at).toBe('2026-10-12T06:15:00.000Z')

    expect(await tick('2026-10-12T06:15:00Z')).toMatchObject({ failed: 1 })
    expect(row().next_attempt_at).toBe('2026-10-12T10:15:00.000Z')

    expect(await tick('2026-10-12T10:15:00Z')).toMatchObject({ gaveUp: 1 })
    expect(row()).toMatchObject({ status: 'gave_up', attempts: 4, next_attempt_at: null })
    expect(row().preview).toMatchObject({ source: 'fallback' })

    // Finished: later ticks leave it alone.
    expect(await tick('2026-10-12T14:15:00Z')).toMatchObject({ processed: 0 })
    expect(row().attempts).toBe(4)
  })

  it('counts a broken AI setup as a failed attempt, and a later success clears it', async () => {
    const { store, rows } = memoryStore([cand()])
    await runWeeklyHabits(
      deps(store, {
        buildProposer: async () => {
          throw new Error('no key')
        },
      })
    )
    expect(rows.get(`u1|${WEEK}`)).toMatchObject({ status: 'failed', attempts: 1 })
    const s = await runWeeklyHabits(deps(store, { now: new Date('2026-10-12T05:20:00Z') }))
    expect(s.succeeded).toBe(1)
    expect(rows.get(`u1|${WEEK}`)).toMatchObject({ status: 'succeeded', attempts: 2 })
  })

  it('reclaims a crashed running row after the lease', async () => {
    const { store, rows } = memoryStore([cand()])
    await store.ensureRun('u1', WEEK, MON_05)
    const r = rows.get(`u1|${WEEK}`)!
    Object.assign(r, { status: 'running', attempts: 1, started_at: '2026-10-12T05:00:00Z' })
    expect(await runWeeklyHabits(deps(store, { now: new Date('2026-10-12T05:05:00Z') }))).toMatchObject({
      processed: 0,
    })
    const s = await runWeeklyHabits(deps(store, { now: new Date('2026-10-12T05:11:00Z') }))
    expect(s.succeeded).toBe(1)
    expect(r.attempts).toBe(2)
  })

  it('limits the work per tick', async () => {
    const { store } = memoryStore([cand('a'), cand('b'), cand('c')])
    const s = await runWeeklyHabits(deps(store, { maxAthletes: 2 }))
    expect(s.processed).toBe(2)
  })

  it('catches up on Wednesday and plans only the remaining days', async () => {
    setWeatherProvider({ name: 'stub', getDailyForecast: vi.fn(async () => []) })
    const s1 = (id: string, date: string, over: Record<string, unknown> = {}) => ({
      id,
      plan_id: 'p',
      user_id: 'u1',
      scheduled_date: date,
      sport_type: 'run',
      session_type: 'easy',
      description: null,
      target_distance_m: 8000,
      target_duration_s: 2800,
      target_hr_zone: 2,
      status: 'pending',
      completed_activity_id: null,
      ai_notes: null,
      ...over,
    })
    const { client } = makeFakeSupabase({
      tables: {
        training_plans: [
          {
            id: 'p',
            user_id: 'u1',
            title: 'Plan',
            goal: null,
            status: 'active',
            start_date: '2026-10-01',
            end_date: '2026-12-01',
            created_at: '2026-10-01T00:00:00Z',
            recap: null,
            constraints: {},
          },
        ],
        planned_sessions: [
          s1('00000000-0000-4000-8000-000000000001', '2026-10-12'),
          s1('00000000-0000-4000-8000-000000000002', '2026-10-15'),
        ],
        user_settings: [{ user_id: 'u1', timezone: 'UTC' }],
        profiles: [],
      },
    })
    const { store, rows } = memoryStore([cand()])
    const seen: string[] = []
    const s = await runWeeklyHabits({
      store,
      now: WED,
      buildProposer: async () => async (ctx) => {
        seen.push(ctx.fromDate)
        return { summary: null, items: [] }
      },
      preview: (c, weekStart, propose, now) =>
        previewReplan(client, c.userId, { weekStart }, { propose, now, failOnProposerError: true }),
    })
    expect(s.succeeded).toBe(1)
    expect(seen).toEqual(['2026-10-14'])
    expect(rows.get(`u1|${WEEK}`)!.preview).toMatchObject({ weekStart: WEEK, fromDate: '2026-10-14' })
  })
})
