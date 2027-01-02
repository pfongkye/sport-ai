import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fakeClient, type Db } from '@/lib/privacy/__fixtures__'

let db: Db = {}
let authUser: { id: string } | null = null
let failing: string[] = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => fakeClient(db, authUser, failing),
}))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }),
  }
})

import { DELETE } from './route'

const CANARY_WEIGHT = 71.31
const CANARY_DOB = '1987-06-05'
const CANARY_MAX_HR = 197
const NOTE = `Target HR 118-138 bpm (zone 2, from max HR ${CANARY_MAX_HR}).`

let spies: ReturnType<typeof vi.spyOn>[] = []
const logged = () => JSON.stringify(spies.flatMap((s) => s.mock.calls))

const del = (body: unknown, raw = false) =>
  new Request('http://x/api/privacy/delete', {
    method: 'DELETE',
    body: raw ? (body as string) : JSON.stringify(body),
  })
const metric = (user_id: string, date: string, m: string, value: number) => ({
  user_id,
  date,
  metric: m,
  value,
  source: 'athlete_entered',
  confirmed_deviation: false,
})
const soreness = (user_id: string, local_date: string, region: string, value: number) => ({
  id: `${user_id}-${local_date}-${region}`,
  user_id,
  local_date,
  region,
  value,
})
const mine = (table: string, uid = 'u1') => db[table].filter((r) => (r.user_id ?? r.id) === uid)

beforeEach(() => {
  authUser = { id: 'u1' }
  failing = []
  db = {
    profiles: [
      {
        id: 'u1',
        date_of_birth: CANARY_DOB,
        height_cm: 180,
        weight_kg: 70,
        gender: 'other',
        calc_constant: 'male',
      },
      {
        id: 'u2',
        date_of_birth: '2000-01-01',
        height_cm: 150,
        weight_kg: 50,
        gender: 'other',
        calc_constant: 'female',
      },
    ],
    athlete_metrics: [
      metric('u1', '2026-01-01', 'weight_kg', CANARY_WEIGHT),
      metric('u1', '2026-01-02', 'weight_kg', 72),
      metric('u1', '2026-01-01', 'max_hr', 190),
      metric('u1', '2026-01-01', 'resting_hr', 50),
      metric('u2', '2026-01-01', 'weight_kg', 60),
      metric('u2', '2026-01-01', 'max_hr', 180),
    ],
    region_soreness: [
      soreness('u1', '2026-01-01', 'knee_left', 3),
      soreness('u1', '2026-01-02', 'knee_left', 5),
      soreness('u1', '2026-01-02', 'head', 1),
      soreness('u2', '2026-01-02', 'knee_left', 7),
    ],
    planned_sessions: [
      { id: 's1', user_id: 'u1', description: `Easy. ${NOTE}` },
      { id: 's2', user_id: 'u2', description: `Easy. ${NOTE}` },
    ],
    training_plans: [
      {
        id: 'p1',
        user_id: 'u1',
        recap: { schemaVersion: 2, maxHr: { bpm: CANARY_MAX_HR, source: 'athlete_entered' } },
      },
      {
        id: 'p2',
        user_id: 'u2',
        recap: { schemaVersion: 2, maxHr: { bpm: CANARY_MAX_HR, source: 'athlete_entered' } },
      },
    ],
    health_consents: [
      {
        id: 'c1',
        user_id: 'u1',
        kind: 'health_data',
        version: 'v1',
        granted_at: 'g',
        withdrawn_at: null,
      },
      {
        id: 'c2',
        user_id: 'u2',
        kind: 'ai_share',
        version: 'v1',
        granted_at: 'g',
        withdrawn_at: null,
      },
    ],
  }
  spies = [
    vi.spyOn(console, 'info').mockImplementation(() => {}),
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
    vi.spyOn(console, 'log').mockImplementation(() => {}),
  ]
})
afterEach(() => vi.restoreAllMocks())

describe('DELETE /api/privacy/delete', () => {
  it('401 when signed out and deletes nothing', async () => {
    authUser = null
    const before = structuredClone(db)
    expect((await DELETE(del({ scope: 'all' }))).status).toBe(401)
    expect(db).toEqual(before)
  })

  it('deletes every row of one metric for the caller only', async () => {
    const res = await DELETE(del({ scope: 'metric', metric: 'weight_kg' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      deleted: { metrics: 2, soreness: 0, profileFields: 0 },
      consentsKept: true,
    })
    expect(
      mine('athlete_metrics')
        .map((r) => r.metric)
        .sort()
    ).toEqual(['max_hr', 'resting_hr'])
    expect(mine('athlete_metrics', 'u2')).toHaveLength(2)
  })

  it('deletes one metric on one date', async () => {
    const res = await DELETE(del({ scope: 'metric', metric: 'weight_kg', date: '2026-01-01' }))
    expect((await res.json()).deleted.metrics).toBe(1)
    expect(
      mine('athlete_metrics')
        .map((r) => `${r.metric}@${r.date}`)
        .sort()
    ).toEqual(['max_hr@2026-01-01', 'resting_hr@2026-01-01', 'weight_kg@2026-01-02'])
  })

  it('answers 200 with zero when nothing matches', async () => {
    const res = await DELETE(del({ scope: 'metric', metric: 'body_fat_pct' }))
    expect(res.status).toBe(200)
    expect((await res.json()).deleted).toEqual({ metrics: 0, soreness: 0, profileFields: 0 })
  })

  it.each(['gender', 'calc_constant', 'date_of_birth', 'height_cm', 'weight_kg'])(
    'clears profile field %s only',
    async (field) => {
      const res = await DELETE(del({ scope: 'profile', field }))
      expect(await res.json()).toEqual({
        deleted: { metrics: 0, soreness: 0, profileFields: 1 },
        consentsKept: true,
      })
      const p = db.profiles.find((r) => r.id === 'u1')!
      expect(p[field]).toBeNull()
      expect(Object.values(p).filter((v) => v === null)).toHaveLength(1)
      expect(db.profiles.find((r) => r.id === 'u2')![field]).not.toBeNull()
      expect(mine('athlete_metrics')).toHaveLength(4)
    }
  )

  it('all removes every metric row and every health field of the profile', async () => {
    const res = await DELETE(del({ scope: 'all' }))
    expect(await res.json()).toEqual({
      deleted: { metrics: 4, soreness: 3, profileFields: 5 },
      consentsKept: true,
    })
    expect(mine('athlete_metrics')).toHaveLength(0)
    const p = db.profiles.find((r) => r.id === 'u1')!
    expect(p).toMatchObject({
      gender: null,
      calc_constant: null,
      date_of_birth: null,
      height_cm: null,
      weight_kg: null,
    })
    expect(mine('athlete_metrics', 'u2')).toHaveLength(2)
    expect(mine('region_soreness')).toHaveLength(0)
    expect(mine('region_soreness', 'u2')).toHaveLength(1)
    expect(db.profiles.find((r) => r.id === 'u2')).toMatchObject({
      gender: 'other',
      calc_constant: 'female',
    })
  })

  describe('scope soreness', () => {
    it('deletes every rating of the caller only', async () => {
      const res = await DELETE(del({ scope: 'soreness' }))
      expect(await res.json()).toEqual({
        deleted: { metrics: 0, soreness: 3, profileFields: 0 },
        consentsKept: true,
      })
      expect(mine('region_soreness')).toHaveLength(0)
      expect(mine('region_soreness', 'u2')).toHaveLength(1)
      expect(mine('athlete_metrics')).toHaveLength(4)
    })

    it('deletes one region on all days', async () => {
      const res = await DELETE(del({ scope: 'soreness', region: 'knee_left' }))
      expect((await res.json()).deleted.soreness).toBe(2)
      expect(mine('region_soreness').map((r) => r.region)).toEqual(['head'])
      expect(mine('region_soreness', 'u2')).toHaveLength(1)
    })

    it('deletes one region on one day', async () => {
      const res = await DELETE(del({ scope: 'soreness', region: 'knee_left', date: '2026-01-02' }))
      expect((await res.json()).deleted.soreness).toBe(1)
      expect(
        mine('region_soreness')
          .map((r) => `${r.region}@${r.local_date}`)
          .sort()
      ).toEqual(['head@2026-01-02', 'knee_left@2026-01-01'])
    })

    it('400 on an unknown region, a bad date or another key', async () => {
      const before = structuredClone(db)
      for (const bad of [
        { scope: 'soreness', region: 'knee' },
        { scope: 'soreness', date: '2026-02-31' },
        { scope: 'soreness', user_id: 'u2' },
      ]) {
        expect((await DELETE(del(bad))).status, JSON.stringify(bad)).toBe(400)
      }
      expect(db).toEqual(before)
    })

    it('500 when the table read fails and logs the code only', async () => {
      failing = ['region_soreness']
      const res = await DELETE(del({ scope: 'soreness' }))
      expect(res.status).toBe(500)
      expect(logged()).toContain('42501')
      expect(logged()).not.toContain('secret')
    })

    it('logs counts, never regions, dates or values', async () => {
      await DELETE(del({ scope: 'soreness', region: 'knee_left', date: '2026-01-02' }))
      const out = logged()
      expect(out).toContain('"soreness":1')
      expect(out).not.toContain('knee_left')
      expect(out).not.toContain('2026-01-02')
    })
  })

  it('never deletes consent rows', async () => {
    const before = structuredClone(db.health_consents)
    await DELETE(del({ scope: 'all' }))
    await DELETE(del({ scope: 'metric', metric: 'max_hr' }))
    expect(db.health_consents).toEqual(before)
  })

  it('400 on invalid JSON, unknown scope, unknown fields, bad values', async () => {
    const before = structuredClone(db)
    expect((await DELETE(del('{nope', true))).status).toBe(400)
    for (const bad of [
      null,
      [],
      {},
      { scope: 'everything' },
      { scope: 'all', extra: 1 },
      { scope: 'all', userId: 'u2' },
      { scope: 'metric' },
      { scope: 'metric', metric: 'height_cm' },
      { scope: 'metric', metric: 'weight_kg', date: '2026-02-31' },
      { scope: 'metric', metric: 'weight_kg', date: '2026-1-1' },
      { scope: 'metric', metric: 'weight_kg', user_id: 'u2' },
      { scope: 'profile', field: 'display_name' },
      { scope: 'profile', field: 'gender', date: '2026-01-01' },
      { scope: 'profile' },
    ]) {
      const res = await DELETE(del(bad))
      expect(res.status, JSON.stringify(bad)).toBe(400)
      expect((await res.json()).error).toBe('api.privacyDeleteInvalid')
    }
    expect(db).toEqual(before)
  })

  it('500 with an i18n key when the database fails, and logs the code only', async () => {
    failing = ['athlete_metrics']
    const res = await DELETE(del({ scope: 'all' }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.privacyDeleteFailed')
    expect(logged()).toContain('42501')
    expect(logged()).not.toContain('secret')
    expect(logged()).not.toContain('1990-01-01')
  })

  it('logs ids and counts only, never values, dates or the body', async () => {
    await DELETE(del({ scope: 'metric', metric: 'weight_kg', date: '2026-01-01' }))
    await DELETE(del({ scope: 'profile', field: 'date_of_birth' }))
    await DELETE(del({ scope: 'all' }))
    const out = logged()
    expect(out).toContain('u1')
    expect(out).toContain('"metrics":')
    expect(out).not.toContain(String(CANARY_WEIGHT))
    expect(out).not.toContain(CANARY_DOB)
    expect(out).not.toContain('2026-01-01')
  })

  describe('stored max HR in plan text and recaps', () => {
    const planRows = (uid: string) =>
      JSON.stringify(
        [...mine('planned_sessions', uid), ...mine('training_plans', uid)].map((r) => [
          r.description,
          r.recap,
        ])
      )

    it('deleting the max_hr metric scrubs the caller plan text and recap only', async () => {
      const res = await DELETE(del({ scope: 'metric', metric: 'max_hr' }))
      expect(res.status).toBe(200)
      expect(planRows('u1')).not.toContain(String(CANARY_MAX_HR))
      expect(mine('planned_sessions')[0].description).toBe('Easy.')
      expect(mine('training_plans')[0].recap).toEqual({
        schemaVersion: 2,
        maxHr: { bpm: null, source: 'athlete_entered' },
      })
      expect(planRows('u2')).toContain(String(CANARY_MAX_HR))
    })

    it('scope all scrubs too', async () => {
      expect((await DELETE(del({ scope: 'all' }))).status).toBe(200)
      expect(planRows('u1')).not.toContain(String(CANARY_MAX_HR))
      expect(planRows('u2')).toContain(String(CANARY_MAX_HR))
    })

    it('deleting another metric leaves the plan text alone', async () => {
      await DELETE(del({ scope: 'metric', metric: 'weight_kg' }))
      await DELETE(del({ scope: 'metric', metric: 'resting_hr' }))
      expect(planRows('u1')).toContain(String(CANARY_MAX_HR))
    })

    it('a failed scrub answers 500 so the athlete retries, and logs no value', async () => {
      failing = ['training_plans']
      const res = await DELETE(del({ scope: 'metric', metric: 'max_hr' }))
      expect(res.status).toBe(500)
      expect(logged()).not.toContain(String(CANARY_MAX_HR))
    })

    it('logs counts, never the value', async () => {
      await DELETE(del({ scope: 'metric', metric: 'max_hr' }))
      expect(logged()).toContain('planSessions')
      expect(logged()).not.toContain(String(CANARY_MAX_HR))
    })
  })
})
