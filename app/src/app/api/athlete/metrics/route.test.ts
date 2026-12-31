import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Row = Record<string, unknown>
const db: Record<string, Row[]> = {}
let authUser: { id: string } | null = null
let failTable: { table: string; op: string; code: string } | null = null
let adminWrites: Row[] = []

/** Stand-in for the supabase chain. `admin` clients may upsert; user clients may not (035 grants). */
function fakeClient(admin: boolean) {
  return {
    auth: { getUser: async () => ({ data: { user: authUser } }) },
    from: (table: string) => {
      const filters: ((r: Row) => boolean)[] = []
      let op = 'select'
      let payload: Row | null = null
      let limit = Infinity
      let order: { col: string; asc: boolean } | null = null
      const fail = () =>
        failTable && failTable.table === table && failTable.op === op
          ? { data: null, error: { code: failTable.code, message: 'secret message 187.37' } }
          : null
      const run = () => {
        const f = fail()
        if (f) return f
        const rows = (db[table] ??= [])
        if (op === 'update') {
          const hit = rows.filter((r) => filters.every((x) => x(r)))
          hit.forEach((r) => Object.assign(r, payload))
          return { data: hit, error: null }
        }
        let out = rows.filter((r) => filters.every((x) => x(r)))
        if (order)
          out = [...out].sort((a, b) =>
            order!.asc
              ? String(a[order!.col]).localeCompare(String(b[order!.col]))
              : String(b[order!.col]).localeCompare(String(a[order!.col]))
          )
        return { data: out.slice(0, limit), error: null }
      }
      const q: Record<string, unknown> = {
        select: () => q,
        update(p: Row) {
          op = 'update'
          payload = p
          return q
        },
        upsert(p: Row) {
          if (!admin) throw new Error('user client must not write athlete_metrics')
          op = 'upsert'
          payload = p
          return q
        },
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
        gte: (c: string, v: string) => (filters.push((r) => (r[c] as string) >= v), q),
        order: (col: string, o: { ascending: boolean }) => ((order = { col, asc: o.ascending }), q),
        limit: (n: number) => ((limit = n), q),
        maybeSingle: async () => {
          const r = run()
          return { data: r.data?.[0] ?? null, error: r.error }
        },
        single: async () => {
          const f = fail()
          if (f) return f
          const rows = (db[table] ??= [])
          const p = payload as Row
          const i = rows.findIndex(
            (r) => r.user_id === p.user_id && r.date === p.date && r.metric === p.metric
          )
          const now = '2026-01-01T00:00:00Z'
          const row =
            i >= 0
              ? Object.assign(rows[i], p, { updated_at: now })
              : (rows.push({ ...p, created_at: now, updated_at: now }), rows[rows.length - 1])
          adminWrites.push({ ...p })
          return { data: row, error: null }
        },
        then: (res: (v: unknown) => unknown) => res(run()),
      }
      return q
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => fakeClient(false),
  createAdminClient: async () => fakeClient(true),
}))
vi.mock('@/lib/plan/request-timezone', () => ({ readTzCookie: async () => 'UTC' }))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number, extra?: Record<string, unknown>) =>
      NextResponse.json({ error: key, ...extra }, { status }),
  }
})

import { GET, POST } from './route'

const today = new Date().toISOString().slice(0, 10)
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
const post = (body: unknown, raw = false) =>
  new Request('http://x/api/athlete/metrics', {
    method: 'POST',
    body: raw ? (body as string) : JSON.stringify(body),
  })
const metricRow = (metric: string, value: number, date = day(-30), source = 'athlete_entered') => ({
  user_id: 'u1',
  date,
  metric,
  value,
  source,
  confirmed_deviation: false,
  created_at: `${date}T00:00:00Z`,
  updated_at: `${date}T00:00:00Z`,
})
const consent = () =>
  db.health_consents.push({ id: 'c1', user_id: 'u1', kind: 'health_data', withdrawn_at: null })

let logs: string[] = []
beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k]
  db.athlete_metrics = []
  db.health_consents = []
  db.profiles = [{ id: 'u1', date_of_birth: '1986-06-15', weight_kg: null }]
  db.activities = []
  authUser = { id: 'u1' }
  failTable = null
  adminWrites = []
  logs = []
  for (const m of ['log', 'warn', 'error', 'info'] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)))
})
afterEach(() => vi.restoreAllMocks())

describe('POST /api/athlete/metrics', () => {
  it('401 when signed out, nothing written', async () => {
    authUser = null
    expect((await POST(post({ metric: 'weight_kg', value: 70 }))).status).toBe(401)
    expect(adminWrites).toHaveLength(0)
  })

  it('400 on invalid JSON and invalid bodies', async () => {
    expect((await POST(post('{nope', true))).status).toBe(400)
    for (const bad of [
      {},
      { metric: 'height_cm', value: 170 },
      { metric: 'nope', value: 1 },
      { metric: 'weight_kg', value: '70' },
      { metric: 'weight_kg', value: null },
      { metric: 'weight_kg', value: 70, source: 'x' },
      { metric: 'weight_kg', value: 70, date: '2026-02-31' },
      { metric: 'weight_kg', value: 70, date: '12/01/2026' },
      { metric: 'weight_kg', value: 70, confirmedDeviation: 'yes' },
    ]) {
      expect((await POST(post(bad))).status).toBe(400)
    }
    expect(adminWrites).toHaveLength(0)
  })

  it.each([
    ['max_hr', 120, 119],
    ['max_hr', 230, 231],
    ['resting_hr', 25, 24],
    ['resting_hr', 120, 121],
    ['weight_kg', 25, 24.99],
    ['weight_kg', 250, 250.01],
    ['body_fat_pct', 3, 2.99],
    ['body_fat_pct', 60, 60.01],
  ])('%s: %s accepted, %s rejected with the bounds', async (metric, ok, bad) => {
    consent()
    const res = await POST(post({ metric, value: bad, confirmedDeviation: true }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('api.athleteMetricOutOfBounds')
    expect(body.bounds.min).toBeLessThanOrEqual(body.bounds.max)
    expect(adminWrites).toHaveLength(0)
    expect((await POST(post({ metric, value: ok, confirmedDeviation: true }))).status).toBe(200)
    expect(adminWrites).toHaveLength(1)
  })

  it('bounds are checked before consent: out of bounds without consent is 400', async () => {
    expect((await POST(post({ metric: 'max_hr', value: 231 }))).status).toBe(400)
  })

  it('403 and no write for a non-weight metric without consent', async () => {
    for (const [metric, value] of [
      ['max_hr', 180],
      ['resting_hr', 50],
      ['body_fat_pct', 20],
    ] as const) {
      const res = await POST(post({ metric, value }))
      expect(res.status).toBe(403)
      expect((await res.json()).error).toBe('api.athleteMetricConsentRequired')
    }
    expect(adminWrites).toHaveLength(0)
  })

  it('403 when the consent was withdrawn', async () => {
    db.health_consents.push({ user_id: 'u1', kind: 'health_data', withdrawn_at: '2026-01-01' })
    expect((await POST(post({ metric: 'resting_hr', value: 50 }))).status).toBe(403)
  })

  it('weight is accepted without consent', async () => {
    const res = await POST(post({ metric: 'weight_kg', value: 70 }))
    expect(res.status).toBe(200)
    expect(adminWrites).toHaveLength(1)
  })

  it('409 for a 10% deviation without confirmation, with the numbers, and no write', async () => {
    consent()
    db.athlete_metrics.push(metricRow('resting_hr', 50))
    const res = await POST(post({ metric: 'resting_hr', value: 55 }))
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body).toMatchObject({
      error: 'api.athleteMetricNeedsConfirmation',
      reference: 50,
      value: 55,
    })
    expect(body.deviation).toBeCloseTo(0.1)
    expect(adminWrites).toHaveLength(0)
  })

  it('409 for a max HR far from the Tanaka estimate when nothing is stored', async () => {
    consent()
    const res = await POST(post({ metric: 'max_hr', value: 200 }))
    // Born 1986-06-15: Tanaka gives about 180 bpm, so 200 deviates by more than 10%.
    expect(res.status).toBe(409)
    expect((await res.json()).reference).toBeGreaterThan(150)
    expect(adminWrites).toHaveLength(0)
  })

  it('writes confirmed_deviation true when the athlete confirms a deviation', async () => {
    consent()
    db.athlete_metrics.push(metricRow('resting_hr', 50))
    const res = await POST(post({ metric: 'resting_hr', value: 55, confirmedDeviation: true }))
    expect(res.status).toBe(200)
    expect(adminWrites[0]).toMatchObject({ value: 55, confirmed_deviation: true })
  })

  it('writes confirmed_deviation false under 10%, even if the client sent true', async () => {
    consent()
    db.athlete_metrics.push(metricRow('resting_hr', 50))
    expect((await POST(post({ metric: 'resting_hr', value: 54 }))).status).toBe(200)
    expect(
      (await POST(post({ metric: 'resting_hr', value: 52, confirmedDeviation: true }))).status
    ).toBe(200)
    expect(adminWrites.map((w) => w.confirmed_deviation)).toEqual([false, false])
  })

  it('writes a first value with no reference (resting HR, no stored row)', async () => {
    consent()
    const res = await POST(post({ metric: 'resting_hr', value: 48 }))
    expect(res.status).toBe(200)
    expect(adminWrites[0]).toMatchObject({ value: 48, confirmed_deviation: false })
    const body = await res.json()
    expect(body.row.value).toBe(48)
    expect(body.current).toMatchObject({
      kind: 'athlete_entered',
      value: 48,
      source: 'athlete_entered',
    })
  })

  it('rejects the formula source and unknown sources', async () => {
    consent()
    const res = await POST(post({ metric: 'max_hr', value: 180, source: 'formula' }))
    expect(res.status).toBe(400)
    expect(adminWrites).toHaveLength(0)
  })

  it('accepts medical_test as a source', async () => {
    consent()
    const res = await POST(post({ metric: 'resting_hr', value: 48, source: 'medical_test' }))
    expect(res.status).toBe(200)
    expect(adminWrites[0].source).toBe('medical_test')
  })

  it('activity_observed only when the value equals the current observed suggestion', async () => {
    consent()
    db.activities.push({
      id: 'a1',
      user_id: 'u1',
      started_at: `${day(-10)}T08:00:00Z`,
      max_hr_bpm: 184,
    })
    const wrong = await POST(post({ metric: 'max_hr', value: 185, source: 'activity_observed' }))
    expect(wrong.status).toBe(400)
    expect((await wrong.json()).error).toBe('api.athleteMetricSourceNotAllowed')
    const notMax = await POST(
      post({ metric: 'resting_hr', value: 184, source: 'activity_observed' })
    )
    expect(notMax.status).toBe(400)
    expect(adminWrites).toHaveLength(0)
    const ok = await POST(post({ metric: 'max_hr', value: 184, source: 'activity_observed' }))
    expect(ok.status).toBe(200)
    expect(adminWrites[0]).toMatchObject({ value: 184, source: 'activity_observed' })
  })

  it('activity_observed with no activity is rejected', async () => {
    consent()
    expect(
      (await POST(post({ metric: 'max_hr', value: 184, source: 'activity_observed' }))).status
    ).toBe(400)
  })

  it('rejects a future date, accepts today and a past date', async () => {
    const future = await POST(post({ metric: 'weight_kg', value: 70, date: day(2) }))
    expect(future.status).toBe(400)
    expect((await future.json()).error).toBe('api.athleteMetricFutureDate')
    expect(adminWrites).toHaveLength(0)
    expect((await POST(post({ metric: 'weight_kg', value: 70, date: today }))).status).toBe(200)
    expect((await POST(post({ metric: 'weight_kg', value: 70, date: day(-3) }))).status).toBe(200)
  })

  it('defaults the date to the local today', async () => {
    await POST(post({ metric: 'weight_kg', value: 70 }))
    expect(adminWrites[0].date).toBe(today)
  })

  it('upserts on (user_id, date, metric): a second write the same day replaces the row', async () => {
    await POST(post({ metric: 'weight_kg', value: 70 }))
    await POST(post({ metric: 'weight_kg', value: 71 }))
    expect(db.athlete_metrics).toHaveLength(1)
    expect(db.athlete_metrics[0].value).toBe(71)
  })

  it('syncs profiles.weight_kg when the written date is the latest weight date', async () => {
    const res = await POST(post({ metric: 'weight_kg', value: 72.5 }))
    expect((await res.json()).profileSync).toBe('synced')
    expect(db.profiles[0].weight_kg).toBe(72.5)
  })

  it('does not touch profiles.weight_kg for a backdated weight', async () => {
    db.athlete_metrics.push(metricRow('weight_kg', 70, day(-1)))
    db.profiles[0].weight_kg = 70
    const res = await POST(post({ metric: 'weight_kg', value: 71, date: day(-5) }))
    const body = await res.json()
    expect(body.profileSync).toBe('skipped')
    expect(db.profiles[0].weight_kg).toBe(70)
    expect(body.current.value).toBe(70)
  })

  it('does not touch profiles for other metrics', async () => {
    consent()
    await POST(post({ metric: 'resting_hr', value: 50 }))
    expect(db.profiles[0].weight_kg).toBeNull()
  })

  it('keeps the stored row and reports profileSync failed when the profile update fails', async () => {
    failTable = { table: 'profiles', op: 'update', code: '42501' }
    const res = await POST(post({ metric: 'weight_kg', value: 70 }))
    expect(res.status).toBe(200)
    expect((await res.json()).profileSync).toBe('failed')
    expect(db.athlete_metrics).toHaveLength(1)
    expect(logs.join('\n')).toContain('profile weight sync failed')
  })

  it('takes user_id from the session even if the body has one', async () => {
    const res = await POST(
      post({ metric: 'weight_kg', value: 70, user_id: 'attacker', userId: 'attacker' })
    )
    expect(res.status).toBe(200)
    expect(adminWrites[0].user_id).toBe('u1')
    expect(db.athlete_metrics.every((r) => r.user_id === 'u1')).toBe(true)
  })

  it('writes with the service role client only (the user client throws on upsert)', async () => {
    expect((await POST(post({ metric: 'weight_kg', value: 70 }))).status).toBe(200)
  })

  it('500 with the migration key when the table is missing', async () => {
    failTable = { table: 'athlete_metrics', op: 'upsert', code: '42P01' }
    const res = await POST(post({ metric: 'weight_kg', value: 70 }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.athleteMetricsMigrationMissing')
  })

  it('500 with the generic key on another database error', async () => {
    failTable = { table: 'athlete_metrics', op: 'upsert', code: '23514' }
    const res = await POST(post({ metric: 'weight_kg', value: 70 }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.athleteMetricsFailed')
  })

  it('500 and no write when the consent lookup fails (fails closed)', async () => {
    failTable = { table: 'health_consents', op: 'select', code: 'XX000' }
    expect((await POST(post({ metric: 'resting_hr', value: 50 }))).status).toBe(500)
    expect(adminWrites).toHaveLength(0)
  })

  it('never logs values, bodies or database messages (canary 187.37)', async () => {
    consent()
    await POST(post({ metric: 'resting_hr', value: 187.37 })) // out of bounds
    await POST(post({ metric: 'max_hr', value: 187.37 })) // 409
    await POST(post({ metric: 'max_hr', value: 187.37, confirmedDeviation: true }))
    await POST(post({ metric: 'weight_kg', value: 87.37 }))
    failTable = { table: 'athlete_metrics', op: 'upsert', code: '23514' }
    await POST(post({ metric: 'max_hr', value: 187.37, confirmedDeviation: true }))
    failTable = { table: 'profiles', op: 'update', code: '42501' }
    await POST(post({ metric: 'weight_kg', value: 87.37, date: today }))
    const out = logs.join('\n')
    expect(logs.length).toBeGreaterThan(0)
    expect(out).not.toContain('187.37')
    expect(out).not.toContain('87.37')
    expect(out).not.toContain('secret message')
    expect(out).toContain('[athlete/metrics]')
  })
})

describe('GET /api/athlete/metrics', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await GET()).status).toBe(401)
  })

  it('returns the Tanaka estimate for max HR when nothing is stored', async () => {
    const body = await (await GET()).json()
    expect(body.asOf).toBe(today)
    expect(body.metrics.max_hr).toMatchObject({
      kind: 'estimate',
      source: 'formula',
      formulaId: 'tanaka_max_hr',
    })
    expect(body.metrics.max_hr.value).toBeGreaterThan(150)
    expect(body.metrics.weight_kg).toBeNull()
    expect(body.metrics.resting_hr).toBeNull()
    expect(body.metrics.body_fat_pct).toBeNull()
  })

  it('returns the stored value with source and date, latest date first', async () => {
    db.athlete_metrics.push(
      metricRow('max_hr', 190, day(-100), 'medical_test'),
      metricRow('max_hr', 188, day(-200)),
      metricRow('weight_kg', 70, day(-10)),
      metricRow('weight_kg', 69, day(-2))
    )
    const body = await (await GET()).json()
    expect(body.metrics.max_hr).toMatchObject({
      kind: 'athlete_entered',
      value: 190,
      source: 'medical_test',
      date: day(-100),
    })
    expect(body.metrics.weight_kg).toMatchObject({ value: 69, date: day(-2) })
  })

  it('returns no max HR when nothing is stored and there is no date of birth', async () => {
    db.profiles[0].date_of_birth = null
    const body = await (await GET()).json()
    expect(body.metrics.max_hr).toBeNull()
  })

  it('returns the observed suggestion when present and null when absent', async () => {
    expect((await (await GET()).json()).observedMaxHr).toBeNull()
    db.activities.push({
      id: 'a1',
      user_id: 'u1',
      started_at: `${day(-10)}T08:00:00Z`,
      max_hr_bpm: 201,
    })
    const body = await (await GET()).json()
    expect(body.observedMaxHr).toMatchObject({ bpm: 201, activityId: 'a1' })
    expect(body.metrics.max_hr.kind).toBe('estimate')
  })

  it('omits the suggestion when it equals the stored value', async () => {
    db.athlete_metrics.push(metricRow('max_hr', 201))
    db.activities.push({
      id: 'a1',
      user_id: 'u1',
      started_at: `${day(-10)}T08:00:00Z`,
      max_hr_bpm: 201,
    })
    expect((await (await GET()).json()).observedMaxHr).toBeNull()
  })

  it('reports the health_data consent flag', async () => {
    expect((await (await GET()).json()).healthConsent).toBe(false)
    consent()
    expect((await (await GET()).json()).healthConsent).toBe(true)
  })

  it('500 with the migration key when the consent table is missing', async () => {
    failTable = { table: 'health_consents', op: 'select', code: 'PGRST205' }
    const res = await GET()
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.athleteMetricsMigrationMissing')
  })
})
