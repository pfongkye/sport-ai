import { describe, expect, it } from 'vitest'
import type { AthleteMetricRow } from '@/types/database'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { deviationReference, latestByMetric, loadLatestMetrics, resolveMaxHr } from './metrics'
import { loadObservedMaxHr, observedWindowStart, pickObservedMaxHr } from './observed-hr'

const row = (over: Partial<AthleteMetricRow>): AthleteMetricRow => ({
  user_id: 'u1',
  date: '2026-12-01',
  metric: 'max_hr',
  value: 185,
  source: 'athlete_entered',
  confirmed_deviation: false,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  ...over,
})

// 40 years old on 2026-12-31: Tanaka 208 - 0.7 * 40 = 180.
const DOB = '1986-06-15'
const AS_OF = '2026-12-31'

describe('observedWindowStart', () => {
  it('is the same day one year earlier', () => {
    expect(observedWindowStart('2026-12-31')).toBe('2025-12-31')
    expect(observedWindowStart('2026-03-01')).toBe('2025-03-01')
  })
  it('maps 29 February to 28 February', () => {
    expect(observedWindowStart('2028-02-29')).toBe('2027-02-28')
  })
})

describe('pickObservedMaxHr', () => {
  const act = (id: string, started_at: string, max_hr_bpm: number | null) => ({
    id,
    started_at,
    max_hr_bpm,
  })

  it('picks the highest max HR in the last 12 months', () => {
    const r = pickObservedMaxHr(
      [
        act('a', '2026-05-01T07:00:00Z', 182),
        act('b', '2026-11-20T07:00:00Z', 188),
        act('c', '2026-12-30T07:00:00Z', 176),
      ],
      AS_OF
    )
    expect(r).toEqual({
      bpm: 188,
      activityId: 'b',
      observedAt: '2026-11-20T07:00:00Z',
      windowStart: '2025-12-31',
    })
  })

  it('ignores activities outside the window, missing values and values outside 120-230', () => {
    const r = pickObservedMaxHr(
      [
        act('old', '2025-12-30T07:00:00Z', 199), // one day before the window
        act('future', '2027-01-01T07:00:00Z', 199),
        act('spike', '2026-06-01T07:00:00Z', 241), // wrist spike, above the hard bound
        act('low', '2026-06-02T07:00:00Z', 110),
        act('none', '2026-06-03T07:00:00Z', null),
        act('ok', '2025-12-31T07:00:00Z', 170), // first day of the window is included
      ],
      AS_OF
    )
    expect(r?.activityId).toBe('ok')
    expect(r?.bpm).toBe(170)
  })

  it('keeps the most recent activity on a tie and returns null with nothing usable', () => {
    const tie = pickObservedMaxHr(
      [act('a', '2026-03-01T07:00:00Z', 180), act('b', '2026-09-01T07:00:00Z', 180)],
      AS_OF
    )
    expect(tie?.activityId).toBe('b')
    expect(pickObservedMaxHr([act('x', '2026-03-01T07:00:00Z', null)], AS_OF)).toBeNull()
    expect(pickObservedMaxHr([], AS_OF)).toBeNull()
  })
})

describe('loadObservedMaxHr', () => {
  it('reads only the athlete activities and applies the window', async () => {
    const { client } = makeFakeSupabase({
      tables: {
        activities: [
          { id: 'mine', user_id: 'u1', started_at: '2026-10-01T07:00:00Z', max_hr_bpm: 186 },
          { id: 'theirs', user_id: 'u2', started_at: '2026-10-01T07:00:00Z', max_hr_bpm: 199 },
          { id: 'old', user_id: 'u1', started_at: '2024-10-01T07:00:00Z', max_hr_bpm: 195 },
        ],
      },
    })
    const r = await loadObservedMaxHr(client as never, 'u1', AS_OF)
    expect(r?.activityId).toBe('mine')
  })

  it('returns null on a query error', async () => {
    const { client } = makeFakeSupabase({ failOn: ['activities.select'] })
    expect(await loadObservedMaxHr(client as never, 'u1', AS_OF)).toBeNull()
  })
})

describe('latestByMetric', () => {
  it('keeps the latest date per metric, then the latest update on the same date', () => {
    const out = latestByMetric([
      row({ date: '2026-11-01', value: 190 }),
      row({ date: '2026-12-01', value: 186 }),
      row({
        metric: 'weight_kg',
        date: '2026-12-05',
        value: 72,
        updated_at: '2026-12-05T08:00:00Z',
      }),
      row({
        metric: 'weight_kg',
        date: '2026-12-05',
        value: 71.5,
        updated_at: '2026-12-05T20:00:00Z',
      }),
    ])
    expect(out.max_hr?.value).toBe(186)
    expect(out.weight_kg?.value).toBe(71.5)
    expect(out.resting_hr).toBeUndefined()
  })
})

describe('resolveMaxHr (Req 2.1-2.3)', () => {
  const observed = {
    bpm: 192,
    activityId: 'a',
    observedAt: '2026-11-20T07:00:00Z',
    windowStart: '2025-12-31',
  }

  it('uses the stored value first, with its source and date, and keeps the observed value as a suggestion', () => {
    const r = resolveMaxHr({
      stored: row({ value: 186, source: 'medical_test' }),
      observed,
      dateOfBirth: DOB,
      asOf: AS_OF,
    })
    expect(r.current).toEqual({
      kind: 'athlete_entered',
      value: 186,
      source: 'medical_test',
      date: '2026-12-01',
      confirmedDeviation: false,
    })
    expect(r.suggestion).toEqual(observed)
  })

  it('falls back to the Tanaka estimate, labelled an estimate, when nothing is stored', () => {
    const r = resolveMaxHr({ stored: null, observed: null, dateOfBirth: DOB, asOf: AS_OF })
    expect(r.current).toMatchObject({
      kind: 'estimate',
      value: 180,
      source: 'formula',
      formulaId: 'tanaka_max_hr',
      formula: 'Tanaka 2001: 208 − 0.7 × age',
    })
    expect(r.current && 'citation' in r.current && r.current.citation).toMatch(/Tanaka/)
    expect(r.suggestion).toBeNull()
  })

  it('never makes the observed value the current one, even with no stored value and no birth date', () => {
    const r = resolveMaxHr({ stored: null, observed, dateOfBirth: null, asOf: AS_OF })
    expect(r.current).toBeNull()
    expect(r.suggestion).toEqual(observed)
  })

  it('drops the suggestion when it equals the current value', () => {
    const r = resolveMaxHr({
      stored: row({ value: 192, source: 'activity_observed' }),
      observed,
      dateOfBirth: DOB,
      asOf: AS_OF,
    })
    expect(r.current?.value).toBe(192)
    expect(r.suggestion).toBeNull()
  })

  it('reads numeric strings from PostgREST as numbers', () => {
    const r = resolveMaxHr({
      stored: row({ value: '186.50' as unknown as number }),
      observed: null,
      dateOfBirth: DOB,
      asOf: AS_OF,
    })
    expect(r.current?.value).toBe(186.5)
  })
})

describe('deviationReference (Req 2.5)', () => {
  const f = { dateOfBirth: DOB, asOf: AS_OF }
  it('is the previous stored value when one exists', () => {
    expect(deviationReference('max_hr', row({ value: 186 }), f)).toBe(186)
    expect(deviationReference('weight_kg', row({ metric: 'weight_kg', value: 72 }), f)).toBe(72)
  })
  it('is the formula value for max HR with nothing stored', () => {
    expect(deviationReference('max_hr', null, f)).toBe(180)
  })
  it('is null for metrics without a formula, or max HR without a birth date', () => {
    expect(deviationReference('resting_hr', null, f)).toBeNull()
    expect(deviationReference('weight_kg', undefined, f)).toBeNull()
    expect(deviationReference('max_hr', null, { dateOfBirth: null, asOf: AS_OF })).toBeNull()
  })
})

// The fake client takes plain records.
const rec = (r: AthleteMetricRow) => ({ ...r }) as Record<string, unknown>

describe('loadLatestMetrics', () => {
  it('returns the latest row of each metric for the athlete only', async () => {
    const { client, calls } = makeFakeSupabase({
      tables: {
        athlete_metrics: [
          rec(row({ date: '2026-11-01', value: 190 })),
          rec(row({ date: '2026-12-01', value: 186 })),
          rec(row({ metric: 'weight_kg', date: '2026-12-20', value: 71 })),
          rec(row({ user_id: 'u2', metric: 'resting_hr', date: '2026-12-20', value: 50 })),
        ],
      },
    })
    const out = await loadLatestMetrics(client as never, 'u1')
    expect(out.max_hr?.value).toBe(186)
    expect(out.weight_kg?.value).toBe(71)
    expect(out.resting_hr).toBeUndefined()
    expect(out.body_fat_pct).toBeUndefined()
    expect(calls.filter((c) => c.table === 'athlete_metrics')).toHaveLength(4)
  })

  it('gives no row for a metric whose query fails', async () => {
    const { client } = makeFakeSupabase({
      tables: { athlete_metrics: [rec(row({}))] },
      failOn: ['athlete_metrics.select'],
    })
    expect(await loadLatestMetrics(client as never, 'u1')).toEqual({})
  })
})
