import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { makeSkeleton, planWithWeeklyKm, validPlanFor } from './plan-fixtures'
import { buildSkeleton } from './plan-skeleton'
import { NO_CONSTRAINTS } from '@/lib/plan/constraints'

// No network, no paid API: mock the AI SDK call and the provider/readiness layers.
const generateObjectMock = vi.fn()
vi.mock('ai', () => ({ generateObject: (...a: unknown[]) => generateObjectMock(...a) }))
vi.mock('../provider', () => ({
  resolveUserAISettings: async () => ({
    settings: { ai_provider: 'openai', ai_model: 'gpt-4o', timezone: 'UTC' },
    userApiKey: null,
  }),
  resolveModel: () => ({}),
}))
vi.mock('../readiness', () => ({ computeReadiness: async () => null }))

import { generateTrainingPlan, PlanGenerationError } from './generate-plan'

const NOW = new Date('2026-10-12T08:00:00Z') // Monday
const GOAL_DATE = '2026-12-06'
const USER = 'user-1'

function seed(extra: Record<string, Record<string, unknown>[]> = {}, failOn: string[] = []) {
  return makeFakeSupabase({
    failOn,
    tables: {
      profiles: [
        { id: USER, primary_goal: 'Marathon 3h30', training_days: ['monday', 'wednesday', 'friday', 'saturday'], sport_prefs: ['run'] },
      ],
      activities: [],
      training_plans: [],
      planned_sessions: [],
      ...extra,
    },
  })
}

describe('generateTrainingPlan (mocked generateObject)', () => {
  beforeEach(() => {
    // Block body on purpose: a function returned from beforeEach is run as a
    // teardown hook, and mockReset() returns the mock itself.
    generateObjectMock.mockReset()
  })

  it('inserts the plan then its sessions, scoped to the user, window set by the skeleton', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables, calls } = seed()

    const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })

    expect(generateObjectMock).toHaveBeenCalledTimes(1) // exactly ONE LLM call
    expect(r.sessionCount).toBe(tables.planned_sessions.length)
    expect(r.sessionCount).toBeGreaterThan(10)
    expect(tables.training_plans).toHaveLength(1)
    expect(tables.training_plans[0]).toMatchObject({
      user_id: USER,
      status: 'active',
      start_date: '2026-10-12',
      end_date: GOAL_DATE,
    })
    expect(tables.planned_sessions.every((s) => s.plan_id === r.planId && s.user_id === USER && s.status === 'pending')).toBe(true)
    const order = calls.filter((c) => c.op === 'insert').map((c) => c.table)
    expect(order).toEqual(['training_plans', 'planned_sessions'])
  })

  it('archives the previous active plan', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables } = seed({
      training_plans: [{ id: 'old', user_id: USER, status: 'active' }],
    })
    const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
    expect(r.archivedPlanIds).toEqual(['old'])
    expect(tables.training_plans.find((p) => p.id === 'old')?.status).toBe('archived')
    expect(tables.training_plans.filter((p) => p.status === 'active')).toHaveLength(1)
  })

  it('on session-insert failure deletes the new plan and reactivates the old one (no empty plan)', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables } = seed(
      { training_plans: [{ id: 'old', user_id: USER, status: 'active' }] },
      ['planned_sessions.insert']
    )
    await expect(generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })).rejects.toMatchObject({
      code: 'PERSIST_FAILED',
    })
    expect(tables.training_plans).toHaveLength(1)
    expect(tables.training_plans[0]).toMatchObject({ id: 'old', status: 'active' })
    expect(tables.planned_sessions).toHaveLength(0)
  })

  it('writes nothing when the model plan breaks a guardrail', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    const bad = validPlanFor(sk)
    bad.sessions.push({ ...bad.sessions[0], scheduledDate: '2027-03-01' })
    generateObjectMock.mockResolvedValue({ object: bad })
    const { client, tables, calls } = seed()
    const err = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW }).catch((e) => e)
    expect(err).toBeInstanceOf(PlanGenerationError)
    expect(err.code).toBe('INVALID_PLAN')
    expect(tables.training_plans).toHaveLength(0)
    expect(calls.some((c) => c.op === 'insert')).toBe(false)
  })

  it('maps a model failure to GENERATION_FAILED and writes nothing', async () => {
    generateObjectMock.mockImplementation(() =>
      Promise.reject(Object.assign(new Error('model unavailable'), { name: 'APICallError' }))
    )
    const { client, tables } = seed()
    const e = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW }).catch((x) => x)
    expect(e.code).toBe('GENERATION_FAILED')
    expect(tables.training_plans).toHaveLength(0)
  })

  it('rejects a too-soon goal date before calling the model', async () => {
    const { client } = seed()
    await expect(generateTrainingPlan(client, USER, { goalDate: '2026-10-14', now: NOW })).rejects.toMatchObject({
      code: 'GOAL_TOO_SOON',
    })
    expect(generateObjectMock).not.toHaveBeenCalled()
  })

  describe('near-miss recovery', () => {
    const sk = () => makeSkeleton({ goalDate: GOAL_DATE, baseline: 30 })
    // TODAY 2026-10-12, baseline 30: weekly caps 30/33/36.3/...; week 3 jumps 20.1 -> 23.0.
    const NEAR_MISS = [20.1, 20.1, 23.0, 22.0, 22.5, 23, 24, 15]
    // 4 qualifying weeks of 2 x 15 km = 30 km/week, so the recap baseline is 30.
    const ACTS = {
      activities: ['2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'].flatMap((monday) =>
        ['T07:00:00Z', 'T17:00:00Z'].map((t) => ({
          user_id: USER,
          sport_type: 'run',
          started_at: `${monday}${t}`,
          distance_m: 15000,
          duration_s: 5400,
        }))
      ),
    }
    const HOPELESS = [20.1, 20.1, 40, 22, 22.5, 23, 24, 15]

    it('repairs a 14% jump, persists the plan and returns the adjustment', async () => {
      generateObjectMock.mockResolvedValue({ object: planWithWeeklyKm(sk(), NEAR_MISS) })
      const { client, tables } = seed(ACTS)
      const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
      expect(generateObjectMock).toHaveBeenCalledTimes(1)
      expect(r.adjustments).toHaveLength(1)
      expect(r.adjustments[0]).toMatch(/Week of 2026-10-26 reduced from 23\.0 km to 22\.\d km/)
      expect(tables.training_plans).toHaveLength(1)
      const week = tables.planned_sessions.filter((s) => (s.scheduled_date as string) >= '2026-10-26' && (s.scheduled_date as string) <= '2026-11-01')
      const km = week.reduce((a, s) => a + (s.target_distance_m as number), 0) / 1000
      expect(km).toBeLessThanOrEqual(22.11)
      expect(week.every((s) => typeof s.ai_notes === 'string')).toBe(true)
    })

    it('retries once on a hard (structural) violation, then rejects and saves nothing', async () => {
      const bad = planWithWeeklyKm(sk(), NEAR_MISS)
      bad.sessions.push({ ...bad.sessions[0], scheduledDate: '2027-03-01' })
      generateObjectMock.mockResolvedValue({ object: bad })
      const { client, tables, calls } = seed(ACTS)
      const err = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW }).catch((e) => e)
      expect(err.code).toBe('INVALID_PLAN')
      expect(generateObjectMock).toHaveBeenCalledTimes(2)
      const second = (generateObjectMock.mock.calls[1][0] as { prompt: string }).prompt
      expect(second).toMatch(/PREVIOUS ATTEMPT WAS REJECTED/)
      expect(second).toMatch(/outside the plan window/)
      expect(tables.training_plans).toHaveLength(0)
      expect(calls.some((c) => c.op === 'insert')).toBe(false)
    })

    it('saves the plan when the retry fixes a hard violation', async () => {
      const bad = validPlanFor(sk())
      bad.sessions.push({ ...bad.sessions[0], scheduledDate: '2027-03-01' })
      generateObjectMock
        .mockResolvedValueOnce({ object: bad })
        .mockResolvedValueOnce({ object: validPlanFor(sk()) })
      const { client, tables } = seed(ACTS)
      await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
      expect(generateObjectMock).toHaveBeenCalledTimes(2)
      expect(tables.training_plans).toHaveLength(1)
    })

    it('relabels the longest run when a week has no long run, without a retry', async () => {
      const plan = validPlanFor(sk())
      const w = sk().weeks[2]
      for (const s of plan.sessions) {
        if (w.slotDates.includes(s.scheduledDate)) s.sessionType = 'easy'
      }
      generateObjectMock.mockResolvedValue({ object: plan })
      const { client, tables } = seed(ACTS)
      const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
      expect(generateObjectMock).toHaveBeenCalledTimes(1)
      expect(r.adjustments.join(' ')).toMatch(new RegExp(`Week of ${w.weekStart}: the longest run was relabelled`))
      const longs = tables.planned_sessions.filter((s) => w.slotDates.includes(s.scheduled_date as string) && s.session_type === 'long run')
      expect(longs).toHaveLength(1)
      expect(longs[0].ai_notes).toMatch(/Relabelled/)
    })

    it('retries exactly once with the violations as feedback, then rejects', async () => {
      generateObjectMock.mockResolvedValue({ object: planWithWeeklyKm(sk(), HOPELESS) })
      const { client, tables } = seed(ACTS)
      const err = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW }).catch((e) => e)
      expect(err).toBeInstanceOf(PlanGenerationError)
      expect(err.code).toBe('INVALID_PLAN')
      expect(generateObjectMock).toHaveBeenCalledTimes(2)
      const [first, second] = generateObjectMock.mock.calls.map((c) => (c[0] as { prompt: string }).prompt)
      expect(first).not.toMatch(/PREVIOUS ATTEMPT WAS REJECTED/)
      expect(second).toMatch(/PREVIOUS ATTEMPT WAS REJECTED/)
      expect(second).toMatch(/Week of 2026-10-26/)
      expect(tables.training_plans).toHaveLength(0)
    })

    it('persists when the retry succeeds', async () => {
      generateObjectMock
        .mockResolvedValueOnce({ object: planWithWeeklyKm(sk(), HOPELESS) })
        .mockResolvedValueOnce({ object: validPlanFor(sk()) })
      const { client, tables } = seed(ACTS)
      const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
      expect(generateObjectMock).toHaveBeenCalledTimes(2)
      expect(tables.training_plans).toHaveLength(1)
      expect(r.adjustments).toEqual([])
    })

    it('tells the model each week\'s maximum km (previous week x 1.10 and the absolute cap)', async () => {
      generateObjectMock.mockResolvedValue({ object: validPlanFor(sk()) })
      const { client } = seed(ACTS)
      await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
      const { prompt, system } = generateObjectMock.mock.calls[0][0] as { prompt: string; system: string }
      const weeks = JSON.parse(prompt.split('Weekly skeleton (JSON):\n')[1].split('\n')[0]) as { targetRunKm: number; maxRunKm: number }[]
      expect(weeks[0].maxRunKm).toBeCloseTo(weeks[0].targetRunKm * 1.15, 1)
      expect(weeks[2].maxRunKm).toBeCloseTo(Math.min(weeks[2].targetRunKm * 1.15, weeks[1].targetRunKm * 1.1), 1)
      expect(prompt).toMatch(/sum of the run session distances/)
      expect(system).toMatch(/maxRunKm/)
    })
  })
})

describe('dashboard goal (profiles.primary_goal)', () => {
  const MANUAL = 'My manually edited goal'
  const withManualGoal = (failOn: string[] = []) =>
    seed({ profiles: [{ id: USER, primary_goal: MANUAL, training_days: ['monday', 'wednesday', 'friday', 'saturday'], sport_prefs: ['run'] }] }, failOn)
  const goalOf = (t: Record<string, Record<string, unknown>[]>) => t.profiles.find((p) => p.id === USER)?.primary_goal

  beforeEach(() => {
    generateObjectMock.mockReset()
  })

  it('a saved plan sets the profile goal to the plan goal, overriding a manual edit', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables, calls } = withManualGoal()
    await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
    expect(goalOf(tables)).toBe('Marathon 3h30')
    expect(goalOf(tables)).toBe(tables.training_plans[0].goal)
    // last write: after the sessions insert
    const writes = calls.filter((c) => c.op !== 'select').map((c) => `${c.table}.${c.op}`)
    expect(writes[writes.length - 1]).toBe('profiles.update')
    expect(writes.indexOf('profiles.update')).toBeGreaterThan(writes.indexOf('planned_sessions.insert'))
  })

  it('caps the stored goal at 300 characters', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: { ...validPlanFor(sk), goal: 'g'.repeat(400) } })
    const { client, tables } = withManualGoal()
    await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
    expect(String(goalOf(tables))).toHaveLength(300)
  })

  it('leaves the goal unchanged when the guardrails reject the plan', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    const bad = validPlanFor(sk)
    bad.sessions.push({ ...bad.sessions[0], scheduledDate: '2027-03-01' })
    generateObjectMock.mockResolvedValue({ object: bad })
    const { client, tables } = withManualGoal()
    await expect(generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })).rejects.toBeInstanceOf(PlanGenerationError)
    expect(goalOf(tables)).toBe(MANUAL)
  })

  it('leaves the goal unchanged when the model fails', async () => {
    generateObjectMock.mockImplementation(() =>
      Promise.reject(Object.assign(new Error('model unavailable'), { name: 'APICallError' }))
    )
    const { client, tables } = withManualGoal()
    await expect(generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })).rejects.toMatchObject({ code: 'GENERATION_FAILED' })
    expect(goalOf(tables)).toBe(MANUAL)
  })

  it('leaves the goal unchanged when the sessions insert fails', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables } = withManualGoal(['planned_sessions.insert'])
    await expect(generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })).rejects.toMatchObject({ code: 'PERSIST_FAILED' })
    expect(goalOf(tables)).toBe(MANUAL)
  })

  it('still returns the plan (and logs) when the profile update fails', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables } = withManualGoal(['profiles.update'])
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
      expect(r.sessionCount).toBeGreaterThan(10)
      expect(tables.training_plans).toHaveLength(1)
      expect(goalOf(tables)).toBe(MANUAL)
      expect(spy.mock.calls.some((c) => c[0] === '[plan/persist] update profile goal failed')).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('persist failure logging', () => {
  beforeEach(() => {
    generateObjectMock.mockReset()
  })

  it.each([
    ['training_plans.select', '[plan/persist] select active plans failed'],
    ['training_plans.update', '[plan/persist] archive previous plans failed'],
    ['training_plans.insert', '[plan/persist] insert training_plans failed'],
    ['planned_sessions.insert', '[plan/persist] insert planned_sessions failed'],
  ])('logs code, message, details and hint when %s fails, and keeps the client error generic', async (failOn, prefix) => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client } = seed({ training_plans: [{ id: 'old', user_id: USER, status: 'active' }] }, [failOn])
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const err = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW }).catch((e) => e)
      expect(err.code).toBe('PERSIST_FAILED')
      expect(err.message).not.toMatch(/failed$/)
      const call = spy.mock.calls.find((c) => c[0] === prefix)
      expect(call).toBeDefined()
      expect(Object.keys(call![1] as object).sort()).toEqual(['code', 'details', 'hint', 'message'])
      expect((call![1] as { message: string }).message).toBe(`${failOn} failed`)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('training recap in the workflow', () => {
  // 4 qualifying weeks, 2 easy runs each (pace 6:00/km, HR 140, max HR 190) + a long run.
  const acts = ['2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'].flatMap((m) => [
    { user_id: USER, sport_type: 'run', started_at: `${m}T07:00:00Z`, distance_m: 8000, duration_s: 2880, avg_hr_bpm: 140, max_hr_bpm: 190 },
    { user_id: USER, sport_type: 'run', started_at: `${m}T17:00:00Z`, distance_m: 8000, duration_s: 2880, avg_hr_bpm: 140, max_hr_bpm: 190 },
    { user_id: USER, sport_type: 'run', started_at: `${m}T19:00:00Z`, distance_m: 16000, duration_s: 6000, avg_hr_bpm: 142, max_hr_bpm: 190 },
  ])
  const maxHrRow = (value: number, source = 'athlete_entered', date = '2026-09-01') => ({
    user_id: USER, date, metric: 'max_hr', value, source,
  })
  const consentRow = (kind: string, withdrawn_at: string | null = null) => ({ id: `c-${kind}`, user_id: USER, kind, withdrawn_at })
  beforeEach(() => {
    generateObjectMock.mockReset()
  })

  it('puts the recap block in the prompt instead of the per-sport line, and stores the snapshot', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 32 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables } = seed({ activities: acts })
    const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
    const { prompt, system } = generateObjectMock.mock.calls[0][0] as { prompt: string; system: string }
    expect(prompt).toMatch(/=== ATHLETE TRAINING RECAP/)
    expect(prompt).toMatch(/=== END RECAP ===/)
    expect(prompt).toMatch(/Weeks used: 4 of 6/)
    expect(prompt).toMatch(/Easy pace: 6:00 \/km/)
    expect(prompt).not.toMatch(/Recent 4 weeks/)
    expect(prompt).not.toMatch(/HISTORY IS SPARSE/)
    expect(system).toMatch(/ATHLETE TRAINING RECAP/)
    expect(r.recap.baseline.weeklyKm).toBe(32)
    const stored = tables.training_plans[0].recap as { schemaVersion: number; qualifyingWeeks: number; baseline: { weeklyKm: number } }
    expect(stored).toMatchObject({ schemaVersion: 2, qualifyingWeeks: 4, baseline: { weeklyKm: 32 } })
  })

  it('derives durations from the easy pace and keeps the bpm range out of descriptions', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 32 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables } = seed({ activities: acts, athlete_metrics: [maxHrRow(190)] })
    await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
    const easy = tables.planned_sessions.find((s) => s.session_type === 'easy')!
    expect(easy.target_duration_s).toBe(Math.round(((easy.target_distance_m as number) / 1000) * 360))
    expect(easy.description).not.toMatch(/bpm|max HR/)
    expect(easy.target_hr_zone).toBe(2)
  })

  describe('max HR precedence and the ai_share consent', () => {
    // The recorded max HR is 190 in every run. 187 (stored) and 183 (Tanaka at 36) appear nowhere else.
    const born = { id: USER, primary_goal: 'Marathon 3h30', training_days: ['monday', 'wednesday', 'friday', 'saturday'], sport_prefs: ['run'], date_of_birth: '1990-01-01' }
    const run = async (extra: Record<string, Record<string, unknown>[]>) => {
      const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 32 })
      generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
      const { client, tables } = seed({ activities: acts, profiles: [born], ...extra })
      const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
      const { prompt } = generateObjectMock.mock.calls[0][0] as { prompt: string }
      return { prompt, r, tables }
    }

    it('with ai_share the prompt carries the stored max HR and its source; the plan stores neither the bpm nor the value', async () => {
      const { prompt, r, tables } = await run({
        athlete_metrics: [maxHrRow(187, 'medical_test')],
        health_consents: [consentRow('ai_share')],
      })
      expect(prompt).toMatch(/Max HR \(used for zones and the intensity split\): 187 bpm \(medical test\)/)
      expect(r.recap.maxHr).toEqual({ bpm: 187, source: 'medical_test' })
      const easy = tables.planned_sessions.find((s) => s.session_type === 'easy')!
      expect(easy.description).not.toMatch(/bpm|187/)
      // The snapshot keeps the source, not the value.
      expect(tables.training_plans[0].recap).toMatchObject({ maxHr: { bpm: null, source: 'medical_test' } })
      expect(JSON.stringify(tables.training_plans[0].recap)).not.toContain('187')
    })

    it('without ai_share the prompt has no stored value: Tanaka and the observation instead; nothing stored carries it', async () => {
      const { prompt, r, tables } = await run({ athlete_metrics: [maxHrRow(187)], health_consents: [consentRow('health_data')] })
      expect(prompt).not.toContain('187')
      expect(prompt).toMatch(/Max HR \(used for zones and the intensity split\): 183 bpm \(Tanaka formula, 208 minus 0\.7 times age\)/)
      expect(prompt).toMatch(/Highest max heart rate recorded in activities: 190 bpm \(observed in activities, not confirmed by the athlete\)/)
      expect(r.recap.maxHr).toEqual({ bpm: 187, source: 'athlete_entered' })
      const easy = tables.planned_sessions.find((s) => s.session_type === 'easy')!
      expect(easy.description).not.toMatch(/bpm|187/)
      expect(JSON.stringify(tables.training_plans[0].recap)).not.toContain('187')
      expect(JSON.stringify(tables.planned_sessions)).not.toContain('187')
    })

    it('a withdrawn ai_share does not count', async () => {
      const { prompt } = await run({
        athlete_metrics: [maxHrRow(187)],
        health_consents: [consentRow('ai_share', '2026-09-30T00:00:00Z')],
      })
      expect(prompt).not.toContain('187')
    })

    it("another athlete's stored value and consent are never used", async () => {
      const { prompt, r } = await run({
        athlete_metrics: [{ ...maxHrRow(187), user_id: 'other' }],
        health_consents: [{ ...consentRow('ai_share'), user_id: 'other' }],
      })
      expect(prompt).not.toContain('187')
      expect(r.recap.maxHr).toEqual({ bpm: 183, source: 'formula' })
    })

    it('the latest stored value wins', async () => {
      const { r } = await run({ athlete_metrics: [maxHrRow(180, 'athlete_entered', '2026-01-01'), maxHrRow(186, 'medical_test', '2026-08-01')] })
      expect(r.recap.maxHr).toEqual({ bpm: 186, source: 'medical_test' })
    })

    it('no stored value: Tanaka in both, the recorded 190 is only an observation', async () => {
      const { prompt, r } = await run({})
      expect(r.recap.maxHr).toEqual({ bpm: 183, source: 'formula' })
      expect(r.recap.observedMaxHr).toEqual({ bpm: 190 })
      expect(prompt).toMatch(/183 bpm \(Tanaka formula/)
      expect(prompt).toMatch(/not confirmed by the athlete/)
    })

    it('a failed read of the metrics falls back to Tanaka and shares nothing', async () => {
      const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 32 })
      generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
      const { client } = makeFakeSupabase({
        failOn: ['athlete_metrics.select', 'health_consents.select'],
        tables: { profiles: [born], activities: acts, athlete_metrics: [maxHrRow(187)], health_consents: [consentRow('ai_share')], training_plans: [], planned_sessions: [] },
      })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
        expect(r.recap.maxHr).toEqual({ bpm: 183, source: 'formula' })
        expect((generateObjectMock.mock.calls[0][0] as { prompt: string }).prompt).not.toContain('187')
        expect(JSON.stringify(warn.mock.calls)).not.toContain('187')
      } finally {
        warn.mockRestore()
      }
    })
  })

  it('tells the model history is sparse and starts at the training-day fallback', async () => {
    const sk = makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })
    generateObjectMock.mockResolvedValue({ object: validPlanFor(sk) })
    const { client, tables } = seed()
    const r = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
    const { prompt } = generateObjectMock.mock.calls[0][0] as { prompt: string }
    expect(prompt).toMatch(/HISTORY IS SPARSE/)
    expect(r.recap.baseline).toMatchObject({ weeklyKm: 12, source: 'fallback' })
    expect((tables.training_plans[0].recap as { sparse: boolean }).sparse).toBe(true)
  })
})

describe('athlete constraints in the workflow', () => {
  const HISTORY = {
    activities: ['2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'].flatMap((monday) =>
      ['T07:00:00Z', 'T17:00:00Z'].map((t) => ({
        user_id: USER, sport_type: 'run', started_at: `${monday}${t}`, distance_m: 15000, duration_s: 5400,
      }))
    ),
  }
  // Wednesday is unavailable: training days become monday, friday, saturday.
  const constraints = { ...NO_CONSTRAINTS, unavailableWeekdays: ['wednesday'], notes: '1 leisure session per week' }
  const constrainedSkeleton = () =>
    buildSkeleton({ today: '2026-10-12', goalDate: GOAL_DATE, trainingDays: ['monday', 'friday', 'saturday'], baselineWeeklyKm: 30 })

  beforeEach(() => {
    generateObjectMock.mockReset()
  })

  it('removes the unavailable day from the slots, puts the notes in the prompt, and stores the constraints', async () => {
    generateObjectMock.mockResolvedValue({ object: validPlanFor(constrainedSkeleton()) })
    const { client, tables } = seed(HISTORY)
    await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW, constraints })
    const { prompt, system } = generateObjectMock.mock.calls[0][0] as { prompt: string; system: string }
    expect(prompt).toMatch(/=== ATHLETE CONSTRAINTS ===/)
    expect(prompt).toContain('1 leisure session per week')
    expect(prompt).toMatch(/Unavailable weekdays[^\n]*wednesday/)
    expect(system).toMatch(/ATHLETE CONSTRAINTS/)
    const weeks = JSON.parse(prompt.split('Weekly skeleton (JSON):\n')[1].split('\n')[0]) as { slotDates: string[] }[]
    const wednesdays = weeks.flatMap((w) => w.slotDates).filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 3)
    expect(wednesdays).toEqual([])
    expect(tables.planned_sessions.some((s) => new Date(`${s.scheduled_date}T00:00:00Z`).getUTCDay() === 3)).toBe(false)
    expect(tables.training_plans[0].constraints).toEqual(constraints)
  })

  it('rejects (and writes nothing) when the model still schedules on the unavailable day', async () => {
    // A plan built for the UNconstrained 4-day skeleton contains Wednesday sessions.
    generateObjectMock.mockResolvedValue({ object: validPlanFor(makeSkeleton({ goalDate: GOAL_DATE, baseline: 30 })) })
    const { client, tables } = seed(HISTORY)
    const err = await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW, constraints }).catch((e) => e)
    expect(err.code).toBe('INVALID_PLAN')
    expect(err.issues.join(' ')).toMatch(/not one of the athlete's training days/)
    expect(tables.training_plans).toHaveLength(0)
    expect(tables.planned_sessions).toHaveLength(0)
  })

  it('fails with CONSTRAINTS_INVALID, before calling the model, when no training day is left', async () => {
    const { client, tables } = seed()
    const all = { ...NO_CONSTRAINTS, unavailableWeekdays: ['monday', 'wednesday', 'friday', 'saturday'] }
    await expect(
      generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW, constraints: all })
    ).rejects.toMatchObject({ code: 'CONSTRAINTS_INVALID' })
    expect(generateObjectMock).not.toHaveBeenCalled()
    expect(tables.training_plans).toHaveLength(0)
  })

  it('omits the constraints block and column when none are given', async () => {
    generateObjectMock.mockResolvedValue({ object: validPlanFor(makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })) })
    const { client, tables } = seed()
    await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
    const { prompt } = generateObjectMock.mock.calls[0][0] as { prompt: string }
    expect(prompt).not.toMatch(/ATHLETE CONSTRAINTS ===/)
    expect('constraints' in tables.training_plans[0]).toBe(false)
  })
})

describe('race goal in the workflow', () => {
  // GOAL_DATE 2026-12-06 is a Sunday; the profile trains monday/wednesday/friday/saturday.
  const RACE_DATE = GOAL_DATE
  // Marathon-sized history: two 35 km runs per week.
  const MARATHON_HISTORY = {
    activities: ['2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'].flatMap((monday) =>
      ['T07:00:00Z', 'T17:00:00Z'].map((t) => ({
        user_id: USER, sport_type: 'run', started_at: `${monday}${t}`, distance_m: 35000, duration_s: 12600,
      }))
    ),
  }
  const race = { distance: '10k' as const, distanceKm: 10, targetTimeS: 2400 }
  const constraints = { ...NO_CONSTRAINTS, race, limits: { maxLongRunKm: 16 } }
  const raceSkeleton = () => makeSkeleton({ goalDate: RACE_DATE, baseline: 70, race })

  beforeEach(() => {
    generateObjectMock.mockReset()
  })

  it('puts exactly one 10 km race on a non-training Sunday, caps every run, and stores race and limits', async () => {
    const sk = raceSkeleton()
    const draft = validPlanFor(sk)
    // The model forgot the race, scheduled the day before the race, and wrote a marathon-sized long run.
    draft.sessions = draft.sessions.filter((s) => s.scheduledDate !== RACE_DATE)
    draft.sessions.push({ ...draft.sessions[0], scheduledDate: '2026-12-05', sessionType: 'easy' })
    const longIdx = draft.sessions.findIndex((s) => /long/i.test(s.sessionType) && s.scheduledDate > '2026-10-20')
    draft.sessions[longIdx] = { ...draft.sessions[longIdx], targetDistanceM: 32000, targetDurationS: 12000 }
    generateObjectMock.mockResolvedValue({ object: draft })
    const { client, tables } = seed(MARATHON_HISTORY)

    const r = await generateTrainingPlan(client, USER, { goalDate: RACE_DATE, now: NOW, constraints })

    const onRaceDay = tables.planned_sessions.filter((s) => s.scheduled_date === RACE_DATE)
    expect(onRaceDay).toHaveLength(1)
    expect(onRaceDay[0]).toMatchObject({ session_type: 'race', sport_type: 'run', target_distance_m: 10000, target_duration_s: 2400 })
    expect(tables.planned_sessions.some((s) => s.scheduled_date === '2026-12-05')).toBe(false)
    const nonRace = tables.planned_sessions.filter((s) => s.session_type !== 'race' && s.sport_type === 'run')
    expect(Math.max(...nonRace.map((s) => Number(s.target_distance_m)))).toBeLessThanOrEqual(16000)
    expect(r.race).toMatchObject({ distance: '10k', targetTimeS: 2400 })
    expect(r.limits).toMatchObject({ maxWeeklyKm: 55, maxLongRunKm: 16, taperDays: 8 })
    expect(r.adjustments.join(' ')).toMatch(/race \(10 km\) was added/)
    expect(tables.training_plans[0].constraints).toEqual(constraints)
  })

  it('tells the model about the race, the caps and the longer history', async () => {
    generateObjectMock.mockResolvedValue({ object: validPlanFor(raceSkeleton()) })
    const { client } = seed(MARATHON_HISTORY)
    await generateTrainingPlan(client, USER, { goalDate: RACE_DATE, now: NOW, constraints })
    const { prompt, system } = generateObjectMock.mock.calls[0][0] as { prompt: string; system: string }
    expect(prompt).toContain('Race: 10 km on 2026-12-06 (sunday), target 40:00 (4:00/km)')
    expect(prompt).toMatch(/Limits for this plan: peak weekly 55 km, longest run 16 km/)
    expect(prompt).toMatch(/shorter than the athlete's longest recent run \(35 km\)/)
    const weeks = JSON.parse(prompt.split('Weekly skeleton (JSON):\n')[1].split('\n')[0]) as {
      phase: string
      maxLongRunKm: number
      slotDates: string[]
    }[]
    expect(weeks.every((w) => typeof w.maxLongRunKm === 'number' && w.maxLongRunKm <= 16)).toBe(true)
    const last = weeks[weeks.length - 1]
    expect(last.phase).toBe('race')
    expect(last.slotDates).not.toContain(RACE_DATE)
    expect(system).toMatch(/RACE:/)
    expect(system).toMatch(/maxLongRunKm/)
  })

  it('needs a goal date when a race is given', async () => {
    const { client, tables } = seed()
    await expect(generateTrainingPlan(client, USER, { now: NOW, constraints })).rejects.toMatchObject({
      code: 'GOAL_DATE_INVALID',
      message: 'Pick the race date.',
    })
    expect(generateObjectMock).not.toHaveBeenCalled()
    expect(tables.training_plans).toHaveLength(0)
  })

  it('says there is no race for a general block', async () => {
    generateObjectMock.mockResolvedValue({ object: validPlanFor(makeSkeleton({ goalDate: GOAL_DATE, baseline: 12 })) })
    const { client } = seed()
    await generateTrainingPlan(client, USER, { goalDate: GOAL_DATE, now: NOW })
    const { prompt } = generateObjectMock.mock.calls[0][0] as { prompt: string }
    expect(prompt).toContain('No race session')
  })
})
