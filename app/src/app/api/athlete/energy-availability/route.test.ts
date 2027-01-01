import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fakeSupabase, type FakeDb } from '@/test/fake-supabase'

const db: FakeDb = {}
let authUser: { id: string } | null = null
let failTable: { table: string; code: string } | null = null

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => fakeSupabase(db, { user: authUser, failTable }),
}))
vi.mock('@/lib/plan/request-timezone', () => ({ readTzCookie: async () => 'UTC' }))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number, extra?: Record<string, unknown>) =>
      NextResponse.json({ error: key, ...extra }, { status }),
  }
})

import { GET } from './route'

const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
const get = (qs = '') => GET(new Request(`http://x/api/athlete/energy-availability${qs}`))
// Values that must never reach a log (Req 7.6).
const CANARY_KCAL = 2371
const CANARY_BF = 18.37

let logs: string[] = []
beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k]
  db.health_consents = [{ id: 'c1', user_id: 'u1', kind: 'health_data', withdrawn_at: null }]
  db.athlete_metrics = [
    { user_id: 'u1', date: '2026-01-01', metric: 'body_fat_pct', value: CANARY_BF },
    { user_id: 'u2', date: '2026-01-01', metric: 'body_fat_pct', value: 40 },
  ]
  db.profiles = [{ id: 'u1', weight_kg: 60 }]
  db.nutrition_logs = [
    {
      user_id: 'u1',
      status: 'confirmed',
      local_date: yesterday,
      macros: { kcal: CANARY_KCAL },
      items: null,
    },
    {
      user_id: 'u2',
      status: 'confirmed',
      local_date: yesterday,
      macros: { kcal: 5000 },
      items: null,
    },
  ]
  db.activities = []
  authUser = { id: 'u1' }
  failTable = null
  logs = []
  for (const m of ['log', 'warn', 'error', 'info'] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)))
})
afterEach(() => vi.restoreAllMocks())

describe('GET /api/athlete/energy-availability', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await get()).status).toBe(401)
  })

  it('200 with the value for the signed-in athlete only', async () => {
    const res = await get('?days=1')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe('ok')
    expect(body.average.inputs).toMatchObject({ intakeKcal: CANARY_KCAL, bodyFatPct: CANARY_BF })
    expect(body.window).toMatchObject({ endDate: yesterday, days: 1 })
    expect(body.referencePoints).toEqual({ energyBalance: 45, impairedFunctionBelow: 30 })
    // New shape: a range with a point value, the position and the Strava check.
    expect(body.availability.point).toBe(body.availability.low)
    expect(body.availability.low).toBe(body.availability.high)
    expect(body.position).toBe('above_45')
    expect(body.deviceCalories).toMatchObject({ total: 0, summary: 'unclear' })
    expect(body.quality.deviceBasis).toEqual({ confirmed_gross: 0, assumed_gross: 0, uncertain: 0 })
  })

  it('returns a range, the position and the Strava check for a Strava activity', async () => {
    db.activities = [
      {
        id: 's1',
        user_id: 'u1',
        source: 'strava',
        sport_type: 'cycle',
        started_at: `${yesterday}T08:00:00Z`,
        duration_s: 3600,
        distance_m: 30000,
        calories_kcal: 900,
      },
    ]
    const body = await (await get('?days=1')).json()
    expect(body.availability.point).toBeNull()
    expect(body.availability.low).toBeLessThan(body.availability.high)
    expect(body.quality.deviceBasis.uncertain).toBe(1)
    expect(body.quality.notes).toContain('device_calories_uncertain')
    expect(body.deviceCalories.total).toBe(1)
    expect(body.perDay[0].activities[0]).toMatchObject({ source: 'device_uncertain' })
    // No values of the activity in the log.
    await get('?days=1')
    expect(logs.join('\n')).not.toContain('900')
  })

  it('defaults to a 7 day window', async () => {
    expect((await (await get()).json()).window.days).toBe(7)
  })

  it('200 unavailable with reason consent when there is no active consent', async () => {
    db.health_consents = []
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ status: 'unavailable', reason: 'consent' })
  })

  it('200 unavailable with the missing inputs', async () => {
    db.nutrition_logs = []
    db.profiles = [{ id: 'u1', weight_kg: null }]
    expect(await (await get()).json()).toMatchObject({
      status: 'unavailable',
      reason: 'missing_inputs',
      missing: ['weight', 'food_logs'],
    })
  })

  it.each(['0', '29', 'abc', '1.5', '-1', '', '1e1'])('400 for days=%s', async (v) => {
    const res = await get(`?days=${v}`)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('api.energyAvailabilityInvalidDays')
  })

  it('500 and a code only in the log when a read fails', async () => {
    failTable = { table: 'nutrition_logs', code: '42501' }
    const res = await get()
    expect(res.status).toBe(500)
    expect(logs.join('\n')).toContain('42501')
    expect(logs.join('\n')).not.toContain('187.37')
  })

  it('500 migration missing when a table is absent', async () => {
    failTable = { table: 'health_consents', code: '42P01' }
    const res = await get()
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({
      error: 'api.athleteMetricsMigrationMissing',
      code: 'db_migration_missing',
    })
  })

  it('logs the user id and counts, no health value', async () => {
    await get('?days=1')
    const out = logs.join('\n')
    expect(out).toContain('u1')
    expect(out).toContain('"logs":1')
    expect(out).not.toContain(String(CANARY_KCAL))
    expect(out).not.toContain(String(CANARY_BF))
    expect(out).not.toMatch(/kcalPerKgFfm|bodyFat|weight/i)
  })
})
