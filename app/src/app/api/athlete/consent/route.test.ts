import { describe, it, expect, vi, beforeEach } from 'vitest'

type Row = Record<string, unknown>
const db: Record<string, Row[]> = {}
let authUser: { id: string } | null = null
let failOn: { table: string; op: string; code: string } | null = null
let insertRace = false
const adminOps: string[] = []

function fakeAdmin() {
  return {
    from: (table: string) => {
      const filters: ((r: Row) => boolean)[] = []
      let op = 'select'
      let payload: Row = {}
      const rows = () => (db[table] ??= [])
      const fail = () =>
        failOn && failOn.table === table && failOn.op === op
          ? { data: null, error: { code: failOn.code, message: 'secret value 187.37' } }
          : null
      const run = () => {
        const f = fail()
        if (f) return f
        const hit = rows().filter((r) => filters.every((x) => x(r)))
        adminOps.push(`${op}:${table}`)
        if (op === 'update') hit.forEach((r) => Object.assign(r, payload))
        if (op === 'delete') db[table] = rows().filter((r) => !hit.includes(r))
        return { data: hit, error: null }
      }
      const q: Record<string, unknown> = {
        select: () => q,
        insert(p: Row) {
          op = 'insert'
          payload = p
          return q
        },
        update(p: Row) {
          op = 'update'
          payload = p
          return q
        },
        delete() {
          op = 'delete'
          return q
        },
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
        in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
        limit: () => q,
        single: async () => {
          const f = fail()
          if (f) return f
          if (insertRace) {
            insertRace = false
            rows().push({ id: 'raced', user_id: payload.user_id, kind: payload.kind, version: 'x', granted_at: 't', withdrawn_at: null })
            return { data: null, error: { code: '23505', message: 'duplicate' } }
          }
          const row = { id: `c${rows().length + 1}`, granted_at: '2026-12-01T00:00:00Z', withdrawn_at: null, ...payload }
          rows().push(row)
          adminOps.push(`insert:${table}`)
          return { data: row, error: null }
        },
        then: (res: (v: unknown) => unknown) => res(run()),
      }
      return q
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: authUser } }) } }),
  createAdminClient: async () => fakeAdmin(),
}))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number, extra?: Record<string, unknown>) =>
      NextResponse.json({ error: key, ...extra }, { status }),
  }
})

import { POST } from './route'
import { HEALTH_CONSENT_VERSION } from '@/lib/athlete/consent'

const post = (body: unknown, raw = false) =>
  new Request('http://x/api/athlete/consent', {
    method: 'POST',
    body: raw ? (body as string) : JSON.stringify(body),
  })
const NOTE = 'Target HR 118-138 bpm (zone 2, from max HR 197).'
const seedPlans = () => {
  db.planned_sessions = [
    { id: 's1', user_id: 'u1', description: `Easy. ${NOTE}` },
    { id: 's2', user_id: 'u2', description: `Easy. ${NOTE}` },
  ]
  db.training_plans = [
    { id: 'p1', user_id: 'u1', recap: { maxHr: { bpm: 197, source: 'athlete_entered' } } },
    { id: 'p2', user_id: 'u2', recap: { maxHr: { bpm: 197, source: 'athlete_entered' } } },
  ]
}
const soreness = (user_id: string, region: string) => ({ id: `${user_id}-${region}`, user_id, local_date: '2026-12-01', region, value: 4 })
const metric = (user_id: string, m: string) => ({ user_id, date: '2026-12-01', metric: m, value: 60 })

beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k]
  db.health_consents = []
  db.athlete_metrics = []
  db.region_soreness = []
  authUser = { id: 'u1' }
  failOn = null
  insertRace = false
  adminOps.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/athlete/consent', () => {
  it('401 without a session', async () => {
    authUser = null
    expect((await POST(post({ kind: 'health_data', action: 'grant' }))).status).toBe(401)
  })

  it('400 for invalid JSON, unknown kind or action, and extra keys', async () => {
    expect((await POST(post('{', true))).status).toBe(400)
    expect((await POST(post({ kind: 'other', action: 'grant' }))).status).toBe(400)
    expect((await POST(post({ kind: 'health_data', action: 'delete' }))).status).toBe(400)
    expect((await POST(post({ kind: 'health_data', action: 'grant', userId: 'u2' }))).status).toBe(400)
    expect(db.health_consents).toEqual([])
  })

  it('grant inserts a row for the session user with the version constant', async () => {
    const res = await POST(post({ kind: 'health_data', action: 'grant' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.created).toBe(true)
    expect(body.consent).toMatchObject({ user_id: 'u1', kind: 'health_data', version: HEALTH_CONSENT_VERSION })
    expect(db.health_consents).toHaveLength(1)
  })

  it('grant when one is active returns the existing row and inserts nothing', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'ai_share', version: 'old', granted_at: 't', withdrawn_at: null })
    const res = await POST(post({ kind: 'ai_share', action: 'grant' }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ created: false, consent: { id: 'c0', version: 'old' } })
    expect(db.health_consents).toHaveLength(1)
  })

  it('grant after a withdrawal adds a new row and keeps the old one', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'ai_share', version: 'old', granted_at: 't', withdrawn_at: 't2' })
    const res = await POST(post({ kind: 'ai_share', action: 'grant' }))
    expect((await res.json()).created).toBe(true)
    expect(db.health_consents).toHaveLength(2)
  })

  it('grant that loses a race on the unique index returns the active row', async () => {
    insertRace = true
    const res = await POST(post({ kind: 'health_data', action: 'grant' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ created: false, consent: { id: 'raced' } })
  })

  it('withdraw health_data deletes every metric including weight, keeps the consent row and other athletes', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'health_data', version: 'v', granted_at: '2026-01-01T00:00:00Z', withdrawn_at: null })
    db.athlete_metrics.push(
      metric('u1', 'weight_kg'),
      metric('u1', 'resting_hr'),
      metric('u1', 'max_hr'),
      metric('u1', 'body_fat_pct'),
      metric('u2', 'max_hr')
    )
    const res = await POST(post({ kind: 'health_data', action: 'withdraw' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ withdrawn: true, deletedMetrics: 4, deletedSoreness: 0 })
    expect(db.athlete_metrics.map((r) => `${r.user_id}:${r.metric}`).sort()).toEqual(['u2:max_hr'])
    expect(db.health_consents).toHaveLength(1)
    expect(db.health_consents[0].withdrawn_at).toEqual(expect.any(String))
    // Delete first, then withdraw.
    expect(adminOps.indexOf('delete:athlete_metrics')).toBeLessThan(adminOps.indexOf('update:health_consents'))
  })

  it('withdraw health_data deletes every soreness rating of the caller and keeps other athletes', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'health_data', version: 'v', granted_at: 't', withdrawn_at: null })
    db.region_soreness.push(soreness('u1', 'knee_left'), soreness('u1', 'head'), soreness('u2', 'knee_left'))
    const res = await POST(post({ kind: 'health_data', action: 'withdraw' }))
    expect(await res.json()).toEqual({ withdrawn: true, deletedMetrics: 0, deletedSoreness: 2 })
    expect(db.region_soreness.map((r) => r.user_id)).toEqual(['u2'])
    expect(adminOps.indexOf('delete:region_soreness')).toBeLessThan(adminOps.indexOf('update:health_consents'))
  })

  it('500 on a failed soreness delete keeps the consent active', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'health_data', version: 'v', granted_at: 't', withdrawn_at: null })
    db.region_soreness.push(soreness('u1', 'head'))
    failOn = { table: 'region_soreness', op: 'delete', code: '57014' }
    const res = await POST(post({ kind: 'health_data', action: 'withdraw' }))
    expect(res.status).toBe(500)
    expect(db.health_consents[0].withdrawn_at).toBeNull()
    expect(db.region_soreness).toHaveLength(1)
  })

  it('withdraw ai_share leaves the soreness ratings', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'ai_share', version: 'v', granted_at: 't', withdrawn_at: null })
    db.region_soreness.push(soreness('u1', 'head'))
    await POST(post({ kind: 'ai_share', action: 'withdraw' }))
    expect(db.region_soreness).toHaveLength(1)
    expect(adminOps).not.toContain('delete:region_soreness')
  })

  it('withdraw ai_share only withdraws and leaves every metric', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'ai_share', version: 'v', granted_at: 't', withdrawn_at: null })
    db.athlete_metrics.push(metric('u1', 'max_hr'))
    const res = await POST(post({ kind: 'ai_share', action: 'withdraw' }))
    expect(await res.json()).toEqual({ withdrawn: true, deletedMetrics: 0, deletedSoreness: 0 })
    expect(db.athlete_metrics).toHaveLength(1)
    expect(adminOps).not.toContain('delete:athlete_metrics')
  })

  it('withdraw with no active consent answers withdrawn false and still removes orphan HR rows', async () => {
    db.athlete_metrics.push(metric('u1', 'resting_hr'))
    const res = await POST(post({ kind: 'health_data', action: 'withdraw' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ withdrawn: false, deletedMetrics: 1, deletedSoreness: 0 })
  })

  it('withdraw only touches the session user, never a user id from the body', async () => {
    db.health_consents.push({ id: 'c9', user_id: 'u2', kind: 'health_data', version: 'v', granted_at: 't', withdrawn_at: null })
    await POST(post({ kind: 'health_data', action: 'withdraw' }))
    expect(db.health_consents[0].withdrawn_at).toBeNull()
  })

  it('500 on a failed delete keeps the consent active', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'health_data', version: 'v', granted_at: 't', withdrawn_at: null })
    failOn = { table: 'athlete_metrics', op: 'delete', code: '57014' }
    const res = await POST(post({ kind: 'health_data', action: 'withdraw' }))
    expect(res.status).toBe(500)
    expect(db.health_consents[0].withdrawn_at).toBeNull()
  })

  it('500 with its own code when the table is missing (migration 035 not applied)', async () => {
    failOn = { table: 'health_consents', op: 'select', code: '42P01' }
    const res = await POST(post({ kind: 'health_data', action: 'grant' }))
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ code: 'db_migration_missing' })
  })

  it('logs ids, kinds and counts only, never a value or a database message', async () => {
    db.health_consents.push({ id: 'c0', user_id: 'u1', kind: 'health_data', version: 'v', granted_at: 't', withdrawn_at: null })
    db.athlete_metrics.push({ ...metric('u1', 'max_hr'), value: 187.37 })
    await POST(post({ kind: 'health_data', action: 'withdraw' }))
    failOn = { table: 'health_consents', op: 'insert', code: '23514' }
    await POST(post({ kind: 'ai_share', action: 'grant' }))
    const logged = JSON.stringify([
      ...vi.mocked(console.warn).mock.calls,
      ...vi.mocked(console.error).mock.calls,
    ])
    expect(logged).toContain('deletedMetrics')
    expect(logged).not.toContain('187')
    expect(logged).not.toContain('secret')
  })

  describe('stored max HR in plan text and recaps', () => {
    const active = (kind: string) => ({ id: `c-${kind}`, user_id: 'u1', kind, version: 'v', granted_at: 't', withdrawn_at: null })
    const mine = () => JSON.stringify([db.planned_sessions[0], db.training_plans[0]])
    const other = () => JSON.stringify([db.planned_sessions[1], db.training_plans[1]])

    it.each(['health_data', 'ai_share'])('withdrawing %s scrubs the caller plan text and recap only, before the withdrawal', async (kind) => {
      db.health_consents.push(active(kind))
      seedPlans()
      const res = await POST(post({ kind, action: 'withdraw' }))
      expect(res.status).toBe(200)
      expect(mine()).not.toContain('197')
      expect(db.planned_sessions[0].description).toBe('Easy.')
      expect(db.training_plans[0].recap).toEqual({ maxHr: { bpm: null, source: 'athlete_entered' } })
      expect(other()).toContain('197')
      expect(adminOps.indexOf('update:planned_sessions')).toBeLessThan(adminOps.indexOf('update:health_consents'))
    })

    it('grant does not touch the plans', async () => {
      seedPlans()
      await POST(post({ kind: 'ai_share', action: 'grant' }))
      expect(mine()).toContain('197')
    })

    it('a failed scrub keeps the consent active and logs no value', async () => {
      db.health_consents.push(active('ai_share'))
      seedPlans()
      failOn = { table: 'training_plans', op: 'select', code: '57014' }
      const res = await POST(post({ kind: 'ai_share', action: 'withdraw' }))
      expect(res.status).toBe(500)
      expect(db.health_consents[0].withdrawn_at).toBeNull()
      const logs = JSON.stringify([...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.error).mock.calls])
      expect(logs).not.toContain('197')
    })
  })
})
