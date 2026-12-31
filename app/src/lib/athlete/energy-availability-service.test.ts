import { describe, it, expect } from 'vitest'
import { fakeSupabase, type FakeDb } from '@/test/fake-supabase'
import { ENERGY_AVAILABILITY_REFERENCE_POINTS, restingEnergy } from './formulas'
import {
  EnergyAvailabilityQueryError,
  activityEnergy,
  computeEnergyAvailability,
  loadEnergyAvailability,
  logKcal,
  windowDates,
  type ActivityInput,
  type ComputeInput,
  type EnergyAvailabilityResult,
} from './energy-availability-service'

const ok = (r: EnergyAvailabilityResult) => {
  if (r.status !== 'ok') throw new Error(`expected ok, got ${r.reason}`)
  return r
}
const log = (local_date: string, kcal: number | null, items: unknown = null) => ({
  local_date,
  macros: kcal === null ? null : { kcal, protein_g: 1, carbs_g: 1, fat_g: 1, fiber_g: 1 },
  items,
})
const act = (over: Partial<ActivityInput> & { localDate: string }): ActivityInput => ({
  id: 'a1',
  sport_type: 'gym',
  duration_s: null,
  distance_m: null,
  calories_kcal: null,
  ...over,
})
const base = (over: Partial<ComputeInput> = {}): ComputeInput => ({
  endDate: '2026-03-08',
  days: 1,
  bodyFatPct: { value: 20, source: 'athlete_metric', date: '2026-01-01' },
  weightKg: { value: 60, source: 'profile' },
  foodLogs: [],
  activities: [],
  ...over,
})

describe('windowDates', () => {
  it('lists the days ending at endDate, oldest first', () => {
    expect(windowDates('2026-03-08', 3)).toEqual(['2026-03-06', '2026-03-07', '2026-03-08'])
  })
})

describe('logKcal', () => {
  it('reads the numeric kcal', () => {
    expect(logKcal({ macros: { kcal: 640 }, items: null })).toBe(640)
  })
  it.each([
    ['macros null', null],
    ['kcal missing', {}],
    ['kcal as text', { kcal: '640' }],
    ['kcal NaN', { kcal: Number.NaN }],
    ['kcal negative', { kcal: -5 }],
    ['macros not an object', 12],
  ])('has no value when %s', (_n, macros) => {
    expect(logKcal({ macros, items: null })).toBeNull()
  })
  it('has no value when kcal is 0 and every item is unmatched', () => {
    expect(logKcal({ macros: { kcal: 0 }, items: [{ macros: null }, { macros: null }] })).toBeNull()
  })
  it('keeps a 0 kcal log that has a matched item', () => {
    expect(logKcal({ macros: { kcal: 0 }, items: [{ macros: { kcal: 0 } }] })).toBe(0)
  })
})

describe('activityEnergy', () => {
  const rest = restingEnergy({ weightKg: 60, bodyFatPct: 20 })!.range.min // 1406.8 kcal/day
  it('1: a run with a distance uses the net running cost, even with device calories', () => {
    const e = activityEnergy(
      { id: 'r', sport_type: 'run', distance_m: 10000, duration_s: 3600, calories_kcal: 700 },
      60,
      rest
    )
    expect(e).toEqual({ id: 'r', source: 'running_net_cost', kcal: 600 })
  })
  it('2: device calories minus the resting energy of the same duration', () => {
    const e = activityEnergy(
      { id: 'c', sport_type: 'cycle', distance_m: 30000, duration_s: 3600, calories_kcal: 600 },
      60,
      rest
    )
    expect(e.source).toBe('device_minus_resting')
    expect(e.kcal).toBeCloseTo(600 - rest / 24, 1)
  })
  it('2: a run without a distance falls back to device calories', () => {
    const e = activityEnergy(
      { id: 'r', sport_type: 'run', distance_m: null, duration_s: 1800, calories_kcal: 300 },
      60,
      rest
    )
    expect(e.source).toBe('device_minus_resting')
  })
  it('2: never below 0', () => {
    const e = activityEnergy(
      { id: 'g', sport_type: 'gym', distance_m: null, duration_s: 86400, calories_kcal: 100 },
      60,
      rest
    )
    expect(e).toEqual({ id: 'g', source: 'device_minus_resting', kcal: 0 })
  })
  it('3: unknown without distance (run) and without calories', () => {
    expect(
      activityEnergy(
        { id: 'x', sport_type: 'gym', distance_m: null, duration_s: 3600, calories_kcal: null },
        60,
        rest
      )
    ).toEqual({ id: 'x', source: 'unknown', kcal: null })
  })
  it('3: unknown with calories but no duration (the resting share cannot be removed)', () => {
    expect(
      activityEnergy(
        { id: 'x', sport_type: 'gym', distance_m: null, duration_s: null, calories_kcal: 400 },
        60,
        rest
      )
    ).toEqual({ id: 'x', source: 'unknown', kcal: null })
  })
  it('3: a distance on a sport that is not running is not priced', () => {
    expect(
      activityEnergy(
        { id: 'x', sport_type: 'cycle', distance_m: 20000, duration_s: null, calories_kcal: null },
        60,
        rest
      ).source
    ).toBe('unknown')
  })
})

describe('computeEnergyAvailability', () => {
  it("gives the stand's worked example: 60 kg, 20% fat, 2400 in, 500 out = 39.6", () => {
    const r = ok(
      computeEnergyAvailability(
        base({
          foodLogs: [log('2026-03-08', 1400), log('2026-03-08', 1000)],
          // 60 kg x 8.3333 km = 500 kcal net (Margaria)
          activities: [act({ localDate: '2026-03-08', sport_type: 'run', distance_m: 8333.3333 })],
        })
      )
    )
    expect(r.average.inputs).toMatchObject({ intakeKcal: 2400, exerciseKcal: 500, ffmKg: 48 })
    expect(r.average.kcalPerKgFfm).toBeCloseTo(39.583, 3)
    expect(r.average.kcalPerKgFfm.toFixed(1)).toBe('39.6')
    expect(r.perDay[0].kcalPerKgFfm).toBeCloseTo(39.583, 3)
    expect(r.referencePoints).toBe(ENERGY_AVAILABILITY_REFERENCE_POINTS)
    expect(r.average.referencePoints).toEqual({ energyBalance: 45, impairedFunctionBelow: 30 })
  })

  it('returns data and no verdict field', () => {
    const r = ok(computeEnergyAvailability(base({ foodLogs: [log('2026-03-08', 1000)] })))
    expect(JSON.stringify(r)).not.toMatch(/adequate|"low"|verdict|"pass"|"fail"|risk/i)
  })

  it('lists every missing input', () => {
    const r = computeEnergyAvailability(base({ bodyFatPct: null, weightKg: null }))
    expect(r).toMatchObject({
      status: 'unavailable',
      reason: 'missing_inputs',
      missing: ['body_fat', 'weight', 'food_logs'],
    })
  })
  it('is unavailable without body fat only', () => {
    const r = computeEnergyAvailability(
      base({ bodyFatPct: null, foodLogs: [log('2026-03-08', 2000)] })
    )
    expect(r).toMatchObject({ status: 'unavailable', missing: ['body_fat'] })
  })
  it('is unavailable without food logs, even with activities', () => {
    const r = computeEnergyAvailability(
      base({ activities: [act({ localDate: '2026-03-08', calories_kcal: 400, duration_s: 3600 })] })
    )
    expect(r).toMatchObject({ status: 'unavailable', missing: ['food_logs'] })
  })

  it('ignores food logs outside the window and logs with no local_date', () => {
    const r = computeEnergyAvailability(
      base({
        foodLogs: [
          log('2026-03-09', 2000),
          log('2026-03-07', 2000),
          { local_date: null, macros: { kcal: 900 }, items: null },
        ],
      })
    )
    expect(r).toMatchObject({ status: 'unavailable', missing: ['food_logs'] })
  })

  describe('days without food logs', () => {
    const r = ok(
      computeEnergyAvailability(
        base({
          days: 3,
          foodLogs: [log('2026-03-07', 2400)],
          activities: [
            act({ id: 'on', localDate: '2026-03-07', sport_type: 'run', distance_m: 5000 }),
            act({ id: 'off', localDate: '2026-03-06', sport_type: 'run', distance_m: 20000 }),
          ],
        })
      )
    )
    it('leaves them out of the average, with their exercise', () => {
      expect(r.daysUsed).toBe(1)
      expect(r.average.inputs).toMatchObject({ intakeKcal: 2400, exerciseKcal: 300 })
    })
    it('lists them and keeps per-day entries', () => {
      expect(r.quality.daysWithoutFoodLogs).toEqual(['2026-03-06', '2026-03-08'])
      expect(r.quality.notes).toContain('days_without_food_logs')
      expect(r.perDay.map((d) => [d.date, d.hasFoodLog, d.kcalPerKgFfm === null])).toEqual([
        ['2026-03-06', false, true],
        ['2026-03-07', true, false],
        ['2026-03-08', false, true],
      ])
      expect(r.perDay[0].exerciseKcal).toBe(1200)
    })
  })

  it('averages over the logged days of the window', () => {
    const r = ok(
      computeEnergyAvailability(
        base({
          days: 3,
          foodLogs: [log('2026-03-06', 2000), log('2026-03-08', 3000), log('2026-03-08', 400)],
          activities: [
            act({ localDate: '2026-03-06', sport_type: 'run', distance_m: 10000 }), // 600
            act({ localDate: '2026-03-08', sport_type: 'run', distance_m: 5000 }), // 300
          ],
        })
      )
    )
    const day1 = (2000 - 600) / 48
    const day2 = (3400 - 300) / 48
    expect(r.perDay[0].kcalPerKgFfm).toBeCloseTo(day1, 6)
    expect(r.perDay[2].kcalPerKgFfm).toBeCloseTo(day2, 6)
    expect(r.average.kcalPerKgFfm).toBeCloseTo((day1 + day2) / 2, 6)
    expect(r.daysUsed).toBe(2)
    expect(r.quality).toMatchObject({ daysInWindow: 3, daysWithFoodLogs: 2, logsCounted: 3 })
  })

  it('counts activities without energy and says exercise is a minimum', () => {
    const r = ok(
      computeEnergyAvailability(
        base({
          foodLogs: [log('2026-03-08', 2000)],
          activities: [
            act({ id: 'u', localDate: '2026-03-08' }),
            act({ id: 'd', localDate: '2026-03-08', calories_kcal: 500, duration_s: 3600 }),
          ],
        })
      )
    )
    expect(r.quality.activitiesWithoutEnergy).toBe(1)
    expect(r.quality.exerciseSources).toEqual({
      running_net_cost: 0,
      device_minus_resting: 1,
      unknown: 1,
    })
    expect(r.quality.notes).toEqual(['activities_without_energy', 'device_calories_assumed_gross'])
    expect(r.perDay[0].activities.find((a) => a.id === 'u')).toEqual({
      id: 'u',
      source: 'unknown',
      kcal: null,
    })
  })

  it('reports the inputs with their sources', () => {
    const r = ok(computeEnergyAvailability(base({ foodLogs: [log('2026-03-08', 2000)] })))
    expect(r.inputs.bodyFatPct).toEqual({ value: 20, source: 'athlete_metric', date: '2026-01-01' })
    expect(r.inputs.weightKg).toEqual({ value: 60, source: 'profile' })
    expect(r.inputs.restingKcalPerDay).toBeCloseTo(1406.8, 1)
  })

  describe('logs without values (canary)', () => {
    const noValue = [
      { local_date: '2026-03-08', macros: null, items: null },
      { local_date: '2026-03-08', macros: { kcal: 'lots' }, items: null },
      { local_date: '2026-03-08', macros: { kcal: 0 }, items: [{ macros: null }] },
    ]
    it('are never read as 0 kcal: a day with only such logs has no intake', () => {
      const r = computeEnergyAvailability(base({ foodLogs: noValue }))
      expect(r).toMatchObject({ status: 'unavailable', missing: ['food_logs'] })
    })
    it('add nothing next to a valid log and are counted', () => {
      const r = ok(
        computeEnergyAvailability(base({ foodLogs: [...noValue, log('2026-03-08', 2000)] }))
      )
      expect(r.perDay[0].intakeKcal).toBe(2000)
      expect(r.quality).toMatchObject({ logsCounted: 1, logsWithoutKcal: 3 })
      expect(r.quality.notes).toContain('logs_without_kcal')
    })
  })

  it('can return a negative value without changing it', () => {
    const r = ok(
      computeEnergyAvailability(
        base({
          foodLogs: [log('2026-03-08', 500)],
          activities: [act({ localDate: '2026-03-08', sport_type: 'run', distance_m: 20000 })],
        })
      )
    )
    expect(r.average.kcalPerKgFfm).toBeCloseTo((500 - 1200) / 48, 6)
  })
})

describe('loadEnergyAvailability', () => {
  const now = new Date('2026-03-09T12:00:00Z')
  const seed = (): FakeDb => ({
    health_consents: [{ id: 'c1', user_id: 'u1', kind: 'health_data', withdrawn_at: null }],
    athlete_metrics: [
      { user_id: 'u1', date: '2026-01-01', metric: 'body_fat_pct', value: 25 },
      { user_id: 'u1', date: '2026-02-01', metric: 'body_fat_pct', value: 20 },
      { user_id: 'u1', date: '2026-02-01', metric: 'weight_kg', value: 61 },
    ],
    profiles: [{ id: 'u1', weight_kg: 60 }],
    nutrition_logs: [
      {
        user_id: 'u1',
        status: 'confirmed',
        local_date: '2026-03-08',
        macros: { kcal: 2400 },
        items: null,
      },
    ],
    activities: [
      {
        id: 'a1',
        user_id: 'u1',
        sport_type: 'run',
        started_at: '2026-03-08T07:00:00Z',
        duration_s: 3000,
        distance_m: 8333.3333,
        calories_kcal: 650,
      },
    ],
  })
  const run = (db: FakeDb, o: Partial<Parameters<typeof loadEnergyAvailability>[2]> = {}, f = {}) =>
    loadEnergyAvailability(fakeSupabase(db, f) as never, 'u1', { days: 1, tz: 'UTC', now, ...o })

  it("loads the stand's example from rows: latest body fat, profile weight", async () => {
    const r = ok(await run(seed()))
    expect(r.window).toEqual({ startDate: '2026-03-08', endDate: '2026-03-08', days: 1 })
    expect(r.average.kcalPerKgFfm.toFixed(1)).toBe('39.6')
    expect(r.inputs.bodyFatPct).toEqual({ value: 20, source: 'athlete_metric', date: '2026-02-01' })
    expect(r.inputs.weightKg).toEqual({ value: 60, source: 'profile' })
  })

  it('ends the window yesterday: today is left out', async () => {
    const db = seed()
    db.nutrition_logs.push({
      user_id: 'u1',
      status: 'confirmed',
      local_date: '2026-03-09',
      macros: { kcal: 100 },
      items: null,
    })
    const r = ok(await run(db, { days: 2 }))
    expect(r.window).toEqual({ startDate: '2026-03-07', endDate: '2026-03-08', days: 2 })
    expect(r.quality.logsCounted).toBe(1)
  })

  it('uses the athlete time zone for the end of the window', async () => {
    // 2026-03-09T01:00Z is still 8 March in New York: yesterday is 7 March.
    const r = await run(seed(), { tz: 'America/New_York', now: new Date('2026-03-09T01:00:00Z') })
    expect(r).toMatchObject({ window: { endDate: '2026-03-07' } })
  })

  it('places an activity on its local day, not its UTC day', async () => {
    const db = seed()
    // 2026-03-09T02:00Z = 8 March 22:00 in New York
    db.activities[0].started_at = '2026-03-09T02:00:00Z'
    db.nutrition_logs[0].local_date = '2026-03-08'
    const d = ok(
      await run(db, { days: 2, tz: 'America/New_York', now: new Date('2026-03-10T12:00:00Z') })
    )
    expect(d.perDay.find((x) => x.date === '2026-03-08')!.activities).toHaveLength(1)
  })

  it('draft logs are not counted', async () => {
    const db = seed()
    db.nutrition_logs[0].status = 'draft'
    expect(await run(db)).toMatchObject({ status: 'unavailable', missing: ['food_logs'] })
  })

  it('falls back to the latest weight metric when the profile has none', async () => {
    const db = seed()
    db.profiles[0].weight_kg = null
    const r = ok(await run(db))
    expect(r.inputs.weightKg).toEqual({ value: 61, source: 'athlete_metric', date: '2026-02-01' })
  })

  it('has no weight when neither exists', async () => {
    const db = seed()
    db.profiles[0].weight_kg = null
    db.athlete_metrics = db.athlete_metrics.filter((m) => m.metric !== 'weight_kg')
    expect(await run(db)).toMatchObject({ status: 'unavailable', missing: ['weight'] })
  })

  it('without a health_data consent: unavailable, and body fat and logs are not read', async () => {
    const db = seed()
    db.health_consents[0].withdrawn_at = '2026-03-01T00:00:00Z'
    const read: string[] = []
    const r = await run(db, {}, { onRead: (t: string) => read.push(t) })
    expect(r).toMatchObject({ status: 'unavailable', reason: 'consent', missing: ['body_fat'] })
    expect(read).toEqual(['health_consents'])
  })

  it('a consent of another athlete does not count', async () => {
    const db = seed()
    db.health_consents[0].user_id = 'u2'
    expect(await run(db)).toMatchObject({ status: 'unavailable', reason: 'consent' })
  })

  it("uses no other athlete's rows", async () => {
    const db = seed()
    db.athlete_metrics.push({
      user_id: 'u2',
      date: '2026-03-01',
      metric: 'body_fat_pct',
      value: 40,
    })
    db.nutrition_logs.push({
      user_id: 'u2',
      status: 'confirmed',
      local_date: '2026-03-08',
      macros: { kcal: 9000 },
      items: null,
    })
    db.activities.push({
      id: 'b1',
      user_id: 'u2',
      sport_type: 'run',
      started_at: '2026-03-08T07:00:00Z',
      duration_s: 3000,
      distance_m: 40000,
      calories_kcal: 3000,
    })
    db.profiles.push({ id: 'u2', weight_kg: 90 })
    const r = ok(await run(db))
    expect(r.average.inputs).toMatchObject({
      intakeKcal: 2400,
      exerciseKcal: 500,
      weightKg: 60,
      bodyFatPct: 20,
    })
    expect(r.quality).toMatchObject({ logsCounted: 1, activitiesCounted: 1 })
  })

  it('clamps days to 1..28 and defaults to 7', async () => {
    expect((await run(seed(), { days: 99 })).window.days).toBe(28)
    expect((await run(seed(), { days: 0 })).window.days).toBe(1)
    expect((await run(seed(), { days: undefined })).window.days).toBe(7)
  })

  it('throws an error that holds the Postgres code and no message', async () => {
    const err = await run(
      seed(),
      {},
      { failTable: { table: 'nutrition_logs', code: '42P01' } }
    ).catch((e) => e)
    expect(err).toBeInstanceOf(EnergyAvailabilityQueryError)
    expect(err.pg).toBe('42P01')
    expect(JSON.stringify(err) + err.message).not.toContain('187.37')
  })
})
