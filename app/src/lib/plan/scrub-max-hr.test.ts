import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeClient, type Db } from '@/lib/privacy/__fixtures__'
import type { SupabaseClient } from '@supabase/supabase-js'
import { scrubStoredMaxHr, stripHrTargetNote } from './scrub-max-hr'
import { makeFakeSupabase } from './__fixtures__/fake-supabase'
import { loadActivePlan } from './load-plan'
import { attachHrTargets, loadDisplayMaxHr } from './hr-targets'
import { previewReplan, type ReplanProposer } from './replan'
import { buildReplanPrompt } from '@/lib/ai/prompts/habits'
import { asRecap, computeTrainingRecap, computeTrainingRecaps, toStoredRecap } from '@/lib/ai/workflows/training-recap'
import { buildRecapBlock } from '@/lib/ai/workflows/generate-plan'

// 197 is the canary: it appears only as the stored max HR and in the text derived from it.
const NOTE = 'Target HR 118-138 bpm (zone 2, from max HR 197).'
const CANARY = '197'

let db: Db
const client = () => fakeClient(db, { id: 'u1' }) as unknown as SupabaseClient<never>
const recapWith = (source: string, bpm: number | null) => ({
  schemaVersion: 2,
  weeks: [],
  baseline: { weeklyKm: 20 },
  maxHr: { bpm, source },
})

beforeEach(() => {
  db = {
    planned_sessions: [
      { id: 's1', user_id: 'u1', description: `Easy run. ${NOTE}` },
      { id: 's2', user_id: 'u1', description: NOTE },
      { id: 's3', user_id: 'u1', description: 'Steady.' },
      { id: 's4', user_id: 'u1', description: null },
      { id: 'o1', user_id: 'u2', description: `Other athlete. ${NOTE}` },
    ],
    training_plans: [
      { id: 'p1', user_id: 'u1', recap: recapWith('athlete_entered', 197) },
      { id: 'p2', user_id: 'u1', recap: recapWith('formula', 183) },
      { id: 'p3', user_id: 'u1', recap: null },
      { id: 'po', user_id: 'u2', recap: recapWith('athlete_entered', 197) },
    ],
  }
})
afterEach(() => vi.restoreAllMocks())

describe('stripHrTargetNote', () => {
  it('removes the note and keeps the rest', () => {
    expect(stripHrTargetNote(`Easy run. ${NOTE}`)).toBe('Easy run.')
    expect(stripHrTargetNote(NOTE)).toBeNull()
    expect(stripHrTargetNote('Steady.')).toBe('Steady.')
    expect(stripHrTargetNote(null)).toBeNull()
    expect(stripHrTargetNote(`A ${NOTE} B ${NOTE}`)).toBe('A B')
  })
})

describe('scrubStoredMaxHr', () => {
  it('rewrites the session text and drops the stored value from the recap', async () => {
    const r = await scrubStoredMaxHr(client(), 'u1')
    expect(r).toEqual({ ok: true, counts: { sessions: 2, plans: 1 } })
    const mine = db.planned_sessions.filter((x) => x.user_id === 'u1')
    expect(mine.map((x) => x.description)).toEqual(['Easy run.', null, 'Steady.', null])
    expect(JSON.stringify(mine)).not.toContain(CANARY)
    expect(db.training_plans[0].recap).toEqual(recapWith('athlete_entered', null))
    // The Tanaka value (from the date of birth) is not a stored metric and stays.
    expect(db.training_plans[1].recap).toEqual(recapWith('formula', 183))
  })

  it("never touches another athlete's rows", async () => {
    await scrubStoredMaxHr(client(), 'u1')
    expect(db.planned_sessions.find((x) => x.id === 'o1')!.description).toContain(CANARY)
    expect(JSON.stringify(db.training_plans.find((x) => x.id === 'po'))).toContain(CANARY)
  })

  it('is idempotent', async () => {
    await scrubStoredMaxHr(client(), 'u1')
    expect(await scrubStoredMaxHr(client(), 'u1')).toEqual({ ok: true, counts: { sessions: 0, plans: 0 } })
  })

  it('returns the Postgres code and nothing else on a failure, and logs nothing', async () => {
    const spies = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'info'), vi.spyOn(console, 'log')].map(
      (s) => s.mockImplementation(() => {})
    )
    const r = await scrubStoredMaxHr(fakeClient(db, { id: 'u1' }, ['training_plans']) as unknown as SupabaseClient<never>, 'u1')
    expect(r).toEqual({ ok: false, code: '42501' })
    expect(JSON.stringify(r)).not.toContain(CANARY)
    expect(JSON.stringify(spies.flatMap((s) => s.mock.calls))).not.toContain(CANARY)
  })
})

describe('recap snapshot', () => {
  const recap = computeTrainingRecap([], { trainingDays: ['monday'] }, '2026-10-12')
  const withStored = { ...recap, maxHr: { bpm: 197, source: 'athlete_entered' as const } }

  it('toStoredRecap keeps the source of a stored value and no number', () => {
    const stored = toStoredRecap(withStored)
    expect(stored.maxHr).toEqual({ bpm: null, source: 'athlete_entered' })
    expect(JSON.stringify(stored)).not.toContain(CANARY)
  })
  it('toStoredRecap keeps the Tanaka estimate', () => {
    expect(toStoredRecap({ ...recap, maxHr: { bpm: 183, source: 'formula' } }).maxHr).toEqual({ bpm: 183, source: 'formula' })
  })
  it('asRecap hides a stored value that an old snapshot still holds', () => {
    const old = JSON.parse(JSON.stringify(withStored))
    expect(asRecap(old)?.maxHr).toBeNull()
    expect(asRecap(JSON.parse(JSON.stringify(toStoredRecap(withStored))))?.maxHr).toBeNull()
    expect(asRecap({ ...old, maxHr: { bpm: 183, source: 'formula' } })?.maxHr).toEqual({ bpm: 183, source: 'formula' })
  })
})

describe('what the screen and the AI read', () => {
  const NOW = new Date('2026-10-14T09:00:00Z')
  const row = (id: string, date: string, over: Record<string, unknown> = {}) => ({
    id,
    plan_id: 'p',
    user_id: 'u1',
    scheduled_date: date,
    sport_type: 'run',
    session_type: 'easy',
    description: `Easy run. ${NOTE}`,
    target_distance_m: 8000,
    target_duration_s: 2800,
    target_hr_zone: 2,
    status: 'pending',
    completed_activity_id: null,
    ai_notes: null,
    ...over,
  })
  const seed = () =>
    makeFakeSupabase({
      tables: {
        training_plans: [
          { id: 'p', user_id: 'u1', title: 'Plan', goal: null, status: 'active', start_date: '2026-10-01', end_date: '2026-12-01', created_at: 't', recap: recapWith('athlete_entered', 197), constraints: {} },
        ],
        planned_sessions: [row('aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa', '2026-10-15')],
        user_settings: [{ user_id: 'u1', timezone: 'UTC' }],
        profiles: [{ id: 'u1' }],
        // No health_consents row: the athlete never gave ai_share.
        health_consents: [],
      },
    }).client

  it('loadActivePlan returns old rows without the stored value', async () => {
    const active = await loadActivePlan(seed(), 'u1', NOW)
    expect(JSON.stringify(active)).not.toContain(CANARY)
    expect(active?.sessions[0].description).toBe('Easy run.')
  })

  it('the replan prompt of an athlete without ai_share has no stored max HR', async () => {
    let prompt = ''
    const propose: ReplanProposer = async (ctx) => {
      prompt = buildReplanPrompt(ctx, { weekStart: '2026-10-12' })
      return { summary: null, items: [] }
    }
    await previewReplan(seed(), 'u1', { weekStart: '2026-10-12' }, { propose, now: NOW })
    expect(prompt).toContain('Easy run.')
    expect(prompt).not.toContain(CANARY)
    expect(prompt).not.toMatch(/from max HR/)
  })

  it('the plan prompt recap block carries the stored max HR only with ai_share', () => {
    const profile = { trainingDays: ['monday'], dateOfBirth: '1990-01-01' }
    const stored = { bpm: 197, source: 'athlete_entered' as const }
    const without = computeTrainingRecaps([], profile, '2026-10-12', { stored, aiShare: false })
    const withShare = computeTrainingRecaps([], profile, '2026-10-12', { stored, aiShare: true })
    expect(buildRecapBlock(without.forAi)).not.toContain(CANARY)
    expect(buildRecapBlock(withShare.forAi)).toContain(CANARY)
  })

  it('the bpm range is added for the screen only, from the current max HR', async () => {
    const active = (await loadActivePlan(seed(), 'u1', NOW))!
    expect(attachHrTargets(active, 190).sessions[0].hr_target).toEqual({ low: 114, high: 133, maxHr: 190 })
    expect(attachHrTargets(active, null).sessions[0].hr_target).toBeUndefined()
    expect(active.sessions[0].hr_target).toBeUndefined()
  })

  it('the screen max HR is the stored value, else Tanaka, and follows a deletion', async () => {
    const tables = {
      profiles: [{ id: 'u1', date_of_birth: '1990-01-01' }],
      athlete_metrics: [{ user_id: 'u1', metric: 'max_hr', value: 197, source: 'athlete_entered', date: '2026-01-01' }],
      health_consents: [],
    }
    expect(await loadDisplayMaxHr(makeFakeSupabase({ tables }).client, 'u1', '2026-10-14')).toBe(197)
    expect(await loadDisplayMaxHr(makeFakeSupabase({ tables: { ...tables, athlete_metrics: [] } }).client, 'u1', '2026-10-14')).toBe(183)
    expect(await loadDisplayMaxHr(makeFakeSupabase({ tables: { ...tables, athlete_metrics: [], profiles: [{ id: 'u1' }] } }).client, 'u1', '2026-10-14')).toBeNull()
  })
})
