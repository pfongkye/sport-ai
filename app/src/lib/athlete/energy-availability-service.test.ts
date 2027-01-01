import { describe, it, expect } from 'vitest'
import { fakeSupabase, type FakeDb } from '@/test/fake-supabase'
import { ENERGY_AVAILABILITY_REFERENCE_POINTS, restingEnergy } from './formulas'
import {
  DEVICE_HISTORY_DAYS,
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
  source: 'upload_fit',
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
      { id: 'r', source: 'upload_fit', sport_type: 'run', distance_m: 10000, duration_s: 3600, calories_kcal: 700 },
      60,
      rest
    )
    expect(e).toMatchObject({ id: 'r', source: 'running_net_cost', kcal: { low: 600, high: 600 } })
  })
  it('2: device calories minus the resting energy of the same duration', () => {
    const e = activityEnergy(
      { id: 'c', source: 'upload_fit', sport_type: 'cycle', distance_m: 30000, duration_s: 3600, calories_kcal: 600 },
      60,
      rest
    )
    expect(e.source).toBe('device_minus_resting')
    expect(e.kcal!.low).toBeCloseTo(600 - rest / 24, 1)
    expect(e.kcal!.high).toBe(e.kcal!.low)
    expect(e.deviceBasis).toBe('confirmed_gross')
  })
  it('2: a run without a distance falls back to device calories', () => {
    const e = activityEnergy(
      { id: 'r', source: 'upload_fit', sport_type: 'run', distance_m: null, duration_s: 1800, calories_kcal: 300 },
      60,
      rest
    )
    expect(e.source).toBe('device_minus_resting')
  })
  it('2: never below 0', () => {
    const e = activityEnergy(
      { id: 'g', source: 'upload_fit', sport_type: 'gym', distance_m: null, duration_s: 86400, calories_kcal: 100 },
      60,
      rest
    )
    expect(e).toMatchObject({ id: 'g', source: 'device_minus_resting', kcal: { low: 0, high: 0 } })
  })
  it('3: unknown without distance (run) and without calories', () => {
    expect(
      activityEnergy(
        { id: 'x', source: 'upload_fit', sport_type: 'gym', distance_m: null, duration_s: 3600, calories_kcal: null },
        60,
        rest
      )
    ).toEqual({ id: 'x', source: 'unknown', kcal: null, deviceBasis: null, deviceCalories: null })
  })
  it('3: unknown with calories but no duration (the resting share cannot be removed)', () => {
    expect(
      activityEnergy(
        { id: 'x', source: 'upload_fit', sport_type: 'gym', distance_m: null, duration_s: null, calories_kcal: 400 },
        60,
        rest
      )
    ).toEqual({ id: 'x', source: 'unknown', kcal: null, deviceBasis: null, deviceCalories: null })
  })
  it('3: a distance on a sport that is not running is not priced', () => {
    expect(
      activityEnergy(
        { id: 'x', source: 'upload_fit', sport_type: 'cycle', distance_m: 20000, duration_s: null, calories_kcal: null },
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
    expect(r.perDay[0].availability!.point).toBeCloseTo(39.583, 3)
    expect(r.availability.point).toBeCloseTo(39.583, 3)
    expect(r.availability.low).toBe(r.availability.high)
    expect(r.position).toBe('between_30_45')
    expect(r.belowImpairedReference).toBe(false)
    expect(r.referencePoints).toBe(ENERGY_AVAILABILITY_REFERENCE_POINTS)
    expect(r.average.referencePoints).toEqual({ energyBalance: 45, impairedFunctionBelow: 30 })
  })

  it('returns data and no verdict field', () => {
    const r = ok(computeEnergyAvailability(base({ foodLogs: [log('2026-03-08', 1000)] })))
    expect(JSON.stringify(r)).not.toMatch(/adequate|:"low"|verdict|"pass"|"fail"|risk/i)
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
      expect(r.perDay.map((d) => [d.date, d.hasFoodLog, d.availability === null])).toEqual([
        ['2026-03-06', false, true],
        ['2026-03-07', true, false],
        ['2026-03-08', false, true],
      ])
      expect(r.perDay[0].exerciseKcal).toEqual({ low: 1200, high: 1200 })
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
    expect(r.perDay[0].availability!.point).toBeCloseTo(day1, 6)
    expect(r.perDay[2].availability!.point).toBeCloseTo(day2, 6)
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
      device_uncertain: 0,
      unknown: 1,
    })
    expect(r.quality.deviceBasis).toEqual({ confirmed_gross: 1, assumed_gross: 0, uncertain: 0 })
    expect(r.quality.notes).toEqual(['activities_without_energy'])
    expect(r.perDay[0].activities.find((a) => a.id === 'u')).toEqual({
      id: 'u',
      source: 'unknown',
      kcal: null,
      deviceBasis: null,
      deviceCalories: null,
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

  it('reads Strava activities of the last 90 days for the summary, the window for the value', async () => {
    const db = seed()
    const ride = (id: string, started_at: string, user_id = 'u1', source = 'strava') => ({
      id,
      user_id,
      source,
      sport_type: 'cycle',
      started_at,
      duration_s: 3600,
      distance_m: 30000,
      calories_kcal: 900,
    })
    db.activities.push(
      ride('in', '2026-03-08T09:00:00Z'),
      ride('d90', '2025-12-09T09:00:00Z'), // 9 Dec to 8 Mar is 90 days: first day, inside
      ride('d91', '2025-12-08T09:00:00Z'), // outside
      ride('fit', '2026-02-01T09:00:00Z', 'u1', 'upload_fit'),
      ride('other', '2026-02-01T09:00:00Z', 'u2'),
      ride('today', '2026-03-09T09:00:00Z')
    )
    const r = ok(await run(db))
    expect(r.deviceCalories).toMatchObject({ total: 2, looksTotal: 2, historyDays: 90 })
    expect(r.quality.activitiesCounted).toBe(2)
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

describe('device calorie sources and the energy availability range', () => {
  // 60 kg, 20% fat: resting 1406.8 kcal/day, FFM 48 kg. A 1 h activity has 58.6 kcal of resting energy.
  const rest = restingEnergy({ weightKg: 60, bodyFatPct: 20 })!.range.min
  const restHour = rest / 24
  const one = (over: Partial<ActivityInput>) =>
    ok(
      computeEnergyAvailability(
        base({
          foodLogs: [log('2026-03-08', 2400)],
          activities: [act({ localDate: '2026-03-08', duration_s: 3600, ...over })],
        })
      )
    )

  it('a run with a distance never uses the device value, whatever the source', () => {
    for (const source of ['strava', 'upload_fit', 'upload_tcx', 'manual']) {
      const r = one({ source, sport_type: 'run', distance_m: 10000, calories_kcal: 900 })
      expect(r.perDay[0].activities[0]).toMatchObject({
        source: 'running_net_cost',
        kcal: { low: 600, high: 600 },
        deviceBasis: null,
      })
      expect(r.availability.point).toBeCloseTo((2400 - 600) / 48, 6)
    }
  })

  it.each(['upload_fit', 'garmin'])('%s: gross, resting subtracted, confirmed', (source) => {
    const r = one({ source, calories_kcal: 600 })
    const a = r.perDay[0].activities[0]
    expect(a.source).toBe('device_minus_resting')
    expect(a.deviceBasis).toBe('confirmed_gross')
    expect(a.kcal!.low).toBeCloseTo(600 - restHour, 1)
    expect(a.kcal!.high).toBe(a.kcal!.low)
    expect(r.availability.point).not.toBeNull()
    expect(r.quality.notes).not.toContain('device_calories_assumed_gross')
    expect(r.quality.notes).not.toContain('device_calories_uncertain')
  })

  it('strava: a range from (device - resting) to device', () => {
    const r = one({ source: 'strava', sport_type: 'cycle', calories_kcal: 600 })
    const a = r.perDay[0].activities[0]
    expect(a.source).toBe('device_uncertain')
    expect(a.deviceBasis).toBe('uncertain')
    expect(a.kcal!.low).toBeCloseTo(600 - restHour, 1)
    expect(a.kcal!.high).toBe(600)
    expect(r.exerciseKcal.high).toBe(600)
    // EA low uses the high exercise energy, EA high uses the low one.
    expect(r.availability.low).toBeCloseTo((2400 - 600) / 48, 6)
    expect(r.availability.high).toBeCloseTo((2400 - (600 - restHour)) / 48, 2)
    expect(r.availability.point).toBeNull()
    expect(r.average.kcalPerKgFfm).toBeCloseTo(r.availability.high, 6)
    expect(r.quality.exerciseSources.device_uncertain).toBe(1)
    expect(r.quality.deviceBasis).toEqual({ confirmed_gross: 0, assumed_gross: 0, uncertain: 1 })
    expect(r.quality.notes).toEqual(['device_calories_uncertain'])
  })

  it.each(['upload_tcx', 'manual', 'coros', 'upload_gpx'])(
    '%s: keeps the gross reading and records it as assumed',
    (source) => {
      const r = one({ source, calories_kcal: 600 })
      const a = r.perDay[0].activities[0]
      expect(a.source).toBe('device_minus_resting')
      expect(a.deviceBasis).toBe('assumed_gross')
      expect(a.kcal!.low).toBe(a.kcal!.high)
      expect(r.availability.point).not.toBeNull()
      expect(r.quality.notes).toEqual(['device_calories_assumed_gross'])
    }
  )

  it('sums ranges over a day and averages them over the logged days', () => {
    const r = ok(
      computeEnergyAvailability(
        base({
          days: 2,
          foodLogs: [log('2026-03-07', 2000), log('2026-03-08', 2400)],
          activities: [
            act({ id: 's', localDate: '2026-03-07', source: 'strava', calories_kcal: 600, duration_s: 3600 }),
            act({ id: 'f', localDate: '2026-03-07', source: 'upload_fit', calories_kcal: 300, duration_s: 1800 }),
          ],
        })
      )
    )
    const sLow = 600 - restHour
    const fNet = 300 - restHour / 2
    expect(r.perDay[0].exerciseKcal.low).toBeCloseTo(sLow + fNet, 1)
    expect(r.perDay[0].exerciseKcal.high).toBeCloseTo(600 + fNet, 1)
    expect(r.perDay[1].availability).toEqual({ low: 2400 / 48, high: 2400 / 48, point: 2400 / 48 })
    expect(r.exerciseKcal.high).toBeCloseTo((600 + fNet) / 2, 0)
  })

  it('counts the Strava classification per activity and for the window', () => {
    // 60 kg, 1 h ride at 30 km/h: gross 12 x 60 = 720 (504..936), net 661.4 (463..860)
    const ride = { sport_type: 'cycle', distance_m: 30000, duration_s: 3600 }
    const r = ok(
      computeEnergyAvailability(
        base({
          foodLogs: [log('2026-03-08', 2400)],
          activities: [
            act({ id: 't', localDate: '2026-03-08', source: 'strava', calories_kcal: 900, ...ride }),
            act({ id: 'a', localDate: '2026-03-08', source: 'strava', calories_kcal: 480, ...ride }),
            act({ id: 'u', localDate: '2026-03-08', source: 'strava', calories_kcal: 700, ...ride }),
            act({ id: 'n', localDate: '2026-03-08', source: 'strava', sport_type: 'other', calories_kcal: 700, duration_s: 3600 }),
          ],
        })
      )
    )
    const byId = Object.fromEntries(
      r.perDay[0].activities.map((a) => [
        a.id,
        a.deviceCalories === 'not_classifiable' ? 'not_classifiable' : a.deviceCalories?.result,
      ])
    )
    expect(byId).toEqual({ t: 'looks_total', a: 'looks_active', u: 'inconclusive', n: 'not_classifiable' })
    expect(r.deviceCalories).toMatchObject({
      looksTotal: 1,
      looksActive: 1,
      inconclusive: 1,
      notClassifiable: 1,
      total: 4,
      summary: 'unclear',
    })
  })

  it('does not classify or switch on FIT activities', () => {
    const r = one({ source: 'upload_fit', sport_type: 'cycle', distance_m: 30000, calories_kcal: 900 })
    expect(r.perDay[0].activities[0].deviceCalories).toBeNull()
    expect(r.deviceCalories.total).toBe(0)
  })

  it('never switches the calculation on a clear majority: the range stays', () => {
    const ride = { sport_type: 'cycle', distance_m: 30000, duration_s: 3600 }
    const r = ok(
      computeEnergyAvailability(
        base({
          days: 7,
          endDate: '2026-03-08',
          foodLogs: ['02', '03', '04', '05', '06', '07', '08'].map((d) => log(`2026-03-${d}`, 2400)),
          activities: ['02', '03', '04', '05', '06', '07'].map((d) =>
            act({ id: d, localDate: `2026-03-${d}`, source: 'strava', calories_kcal: 900, ...ride })
          ),
        })
      )
    )
    expect(r.deviceCalories.summary).toBe('mostly_total')
    expect(r.availability.point).toBeNull()
    expect(r.availability.low).toBeLessThan(r.availability.high)
  })

  describe('90-day history for the total-or-active summary', () => {
    const ride = { sport_type: 'cycle', distance_m: 30000, duration_s: 3600 }
    const strava = (id: string, localDate: string, kcal: number) =>
      act({ id, localDate, source: 'strava', calories_kcal: kcal, ...ride })
    const windowOnly = base({
      foodLogs: [log('2026-03-08', 2400)],
      activities: [strava('w', '2026-03-08', 900)],
    })

    it('summarizes the history, not the window, and reports the history length', () => {
      const history = ['01-10', '01-20', '02-01', '02-10', '02-20', '03-08'].map((d, i) =>
        strava(`h${i}`, `2026-${d}`, 900)
      )
      const r = ok(
        computeEnergyAvailability({ ...windowOnly, deviceHistory: { days: DEVICE_HISTORY_DAYS, activities: history } })
      )
      expect(r.deviceCalories).toMatchObject({ looksTotal: 6, total: 6, summary: 'mostly_total', historyDays: 90 })
      // The window range is the one of the window activity only, with or without the history.
      expect(r.availability).toEqual(ok(computeEnergyAvailability(windowOnly)).availability)
      expect(r.perDay[0].activities).toHaveLength(1)
    })

    it('stays unclear with fewer than 5 activities told apart in 90 days', () => {
      const history = ['02-01', '02-10', '02-20', '03-08'].map((d, i) => strava(`h${i}`, `2026-${d}`, 900))
      const r = ok(computeEnergyAvailability({ ...windowOnly, deviceHistory: { days: 90, activities: history } }))
      expect(r.deviceCalories).toMatchObject({ looksTotal: 4, summary: 'unclear', minClassified: 5 })
    })

    it('counts only Strava rows and skips runs with a distance (running cost, no device value)', () => {
      const history = [
        act({ id: 'f', localDate: '2026-02-01', source: 'upload_fit', calories_kcal: 900, ...ride }),
        act({ id: 'r', localDate: '2026-02-02', source: 'strava', sport_type: 'run', distance_m: 10000, duration_s: 3000, calories_kcal: 700 }),
        strava('s', '2026-02-03', 480),
      ]
      const r = ok(computeEnergyAvailability({ ...windowOnly, deviceHistory: { days: 90, activities: history } }))
      expect(r.deviceCalories).toMatchObject({ looksActive: 1, total: 1 })
    })

    it('without a history the window is used and historyDays is the window length', () => {
      expect(ok(computeEnergyAvailability(windowOnly)).deviceCalories).toMatchObject({ total: 1, historyDays: 1 })
    })
  })

  it('stand example stays 39.6 as a point value', () => {
    const r = one({ source: 'strava', sport_type: 'run', distance_m: 8333.3333, calories_kcal: 999 })
    expect(r.availability.point!.toFixed(1)).toBe('39.6')
  })

  it('puts the position and the clinician flag on the result', () => {
    const below = ok(computeEnergyAvailability(base({ foodLogs: [log('2026-03-08', 1000)] })))
    expect(below.position).toBe('below_30')
    expect(below.belowImpairedReference).toBe(true)
    // 24 h at 1200 kcal: exercise energy 0 (total reading, resting 1406.8 exceeds it) to 1200.
    // Intake 1500: EA from 6.25 (active reading) to 31.25 (total reading).
    const wide = ok(
      computeEnergyAvailability(
        base({
          foodLogs: [log('2026-03-08', 1500)],
          activities: [
            act({ localDate: '2026-03-08', source: 'strava', sport_type: 'other', calories_kcal: 1200, duration_s: 86400 }),
          ],
        })
      )
    )
    expect(wide.availability.low).toBeCloseTo(6.25, 6)
    expect(wide.availability.high).toBeCloseTo(31.25, 6)
    expect(wide.position).toBe('spans_30')
    expect(wide.belowImpairedReference).toBe(true)
  })
})
