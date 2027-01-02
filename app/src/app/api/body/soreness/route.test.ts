import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type Row = Record<string, unknown>
const db: Record<string, Row[]> = {}
let authUser: { id: string } | null = null
let failTable: { table: string; op: string; code: string } | null = null
let adminWrites: Row[] = []
let userWrites = 0

/**
 * Stand-in for the supabase chain. It applies `.select(cols)` (a route that selects `*` or extra
 * columns would leak them here), eq / gte / lte / is filters, order, and the grants of 037: the
 * user client may select and delete, only the admin client may upsert.
 */
function fakeClient(admin: boolean) {
  return {
    auth: { getUser: async () => ({ data: { user: authUser } }) },
    from: (table: string) => {
      const filters: ((r: Row) => boolean)[] = []
      let op = 'select'
      let payload: Row | null = null
      let cols: string[] | null = null
      const sorts: { col: string; asc: boolean }[] = []
      const fail = () =>
        failTable && failTable.table === table && failTable.op === op
          ? { data: null, error: { code: failTable.code, message: 'secret message value 9' } }
          : null
      const project = (r: Row) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : { ...r })
      const run = () => {
        const f = fail()
        if (f) return f
        const rows = (db[table] ??= [])
        const hit = rows.filter((r) => filters.every((x) => x(r)))
        if (op === 'delete') db[table] = rows.filter((r) => !hit.includes(r))
        const out = [...hit]
        for (const s of [...sorts].reverse())
          out.sort((a, b) => String(a[s.col]).localeCompare(String(b[s.col])) * (s.asc ? 1 : -1))
        return { data: out.map(project), error: null }
      }
      const q: Record<string, unknown> = {
        select: (c?: string) => (c && (cols = c.split(',').map((x) => x.trim())), q),
        delete() {
          op = 'delete'
          return q
        },
        upsert(p: Row) {
          if (!admin) {
            userWrites++
            throw new Error('user client must not write region_soreness')
          }
          op = 'upsert'
          payload = p
          return q
        },
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
        gte: (c: string, v: string) => (filters.push((r) => (r[c] as string) >= v), q),
        lte: (c: string, v: string) => (filters.push((r) => (r[c] as string) <= v), q),
        order: (col: string, o: { ascending: boolean }) => (
          sorts.push({ col, asc: o.ascending }),
          q
        ),
        limit: () => q,
        single: async () => {
          const f = fail()
          if (f) return f
          const rows = (db[table] ??= [])
          const p = payload as Row
          const i = rows.findIndex(
            (r) => r.user_id === p.user_id && r.region === p.region && r.local_date === p.local_date
          )
          const now = '2026-01-01T00:00:00Z'
          const row =
            i >= 0
              ? Object.assign(rows[i], p, { updated_at: now })
              : (rows.push({ id: `id-${rows.length + 1}`, ...p, created_at: now, updated_at: now }),
                rows[rows.length - 1])
          adminWrites.push({ ...p })
          return { data: project(row), error: null }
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

import { DELETE, GET, POST, PUT } from './route'

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
const today = day(0)
const send = (method: 'POST' | 'PUT', body: unknown, raw = false) =>
  new Request('http://x/api/body/soreness', {
    method,
    body: raw ? (body as string) : JSON.stringify(body),
  })
const get = (qs = '') => new Request(`http://x/api/body/soreness${qs}`)
const del = (qs: string) => new Request(`http://x/api/body/soreness${qs}`, { method: 'DELETE' })
const consent = (user_id = 'u1') =>
  db.health_consents.push({ id: `c-${user_id}`, user_id, kind: 'health_data', withdrawn_at: null })
const rating = (
  user_id: string,
  region: string,
  local_date: string,
  value: number,
  id?: string
) => ({
  id: id ?? `${user_id}-${region}-${local_date}`,
  user_id,
  region,
  local_date,
  value,
  created_at: 'c',
  updated_at: 'u',
})

let logs: string[] = []
beforeEach(() => {
  for (const k of Object.keys(db)) delete db[k]
  db.region_soreness = []
  db.health_consents = []
  authUser = { id: 'u1' }
  failTable = null
  adminWrites = []
  userWrites = 0
  logs = []
  for (const m of ['log', 'warn', 'error', 'info'] as const)
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(JSON.stringify(a)))
})
afterEach(() => vi.restoreAllMocks())

describe('POST and PUT /api/body/soreness', () => {
  it('401 when signed out, nothing written', async () => {
    authUser = null
    expect((await POST(send('POST', { region: 'head', localDate: today, value: 1 }))).status).toBe(
      401
    )
    expect(adminWrites).toHaveLength(0)
  })

  it('400 on invalid JSON', async () => {
    expect((await POST(send('POST', '{nope', true))).status).toBe(400)
  })

  it.each([
    ['11', { region: 'head', localDate: today, value: 11 }],
    ['-1', { region: 'head', localDate: today, value: -1 }],
    ['1.5', { region: 'head', localDate: today, value: 1.5 }],
    ['a string', { region: 'head', localDate: today, value: '3' }],
    ['null', { region: 'head', localDate: today, value: null }],
    ['NaN as null', { region: 'head', localDate: today, value: Number.NaN }],
    ['unknown region', { region: 'thigh_left', localDate: today, value: 3 }],
    ['region without side', { region: 'knee', localDate: today, value: 3 }],
    ['sub-area as region', { region: 'quadriceps', localDate: today, value: 3 }],
    ['no region', { localDate: today, value: 3 }],
    ['no date', { region: 'head', value: 3 }],
    ['impossible date', { region: 'head', localDate: '2026-02-31', value: 3 }],
    ['bad date format', { region: 'head', localDate: '12/01/2026', value: 3 }],
  ])('400 for %s, nothing written', async (_n, body) => {
    consent()
    const res = await POST(send('POST', body))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('api.bodySorenessInvalid')
    expect(adminWrites).toHaveLength(0)
  })

  it('accepts 0 and 10 and stores 0 (rated, no soreness)', async () => {
    consent()
    for (const value of [0, 10]) {
      const res = await POST(send('POST', { region: 'head', localDate: today, value }))
      expect(res.status).toBe(200)
      expect((await res.json()).rating.value).toBe(value)
    }
  })

  it('400 with its own key for a date after the athlete today, accepts today and the past', async () => {
    consent()
    const res = await POST(send('POST', { region: 'head', localDate: day(2), value: 3 }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('api.bodySorenessFutureDate')
    expect(adminWrites).toHaveLength(0)
    expect((await POST(send('POST', { region: 'head', localDate: today, value: 3 }))).status).toBe(
      200
    )
    expect(
      (await POST(send('POST', { region: 'head', localDate: day(-30), value: 3 }))).status
    ).toBe(200)
  })

  it('403 with the consent key and no write without a health_data consent', async () => {
    const res = await POST(send('POST', { region: 'head', localDate: today, value: 3 }))
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe('api.bodySorenessConsentRequired')
    expect(adminWrites).toHaveLength(0)
  })

  it('403 when the consent was withdrawn, or belongs to another athlete, or is ai_share', async () => {
    db.health_consents.push(
      { id: 'c1', user_id: 'u1', kind: 'health_data', withdrawn_at: '2026-01-01T00:00:00Z' },
      { id: 'c2', user_id: 'u2', kind: 'health_data', withdrawn_at: null },
      { id: 'c3', user_id: 'u1', kind: 'ai_share', withdrawn_at: null }
    )
    expect((await POST(send('POST', { region: 'head', localDate: today, value: 3 }))).status).toBe(
      403
    )
    expect(adminWrites).toHaveLength(0)
  })

  it('writes with the service role for the session user and returns the listed columns only', async () => {
    consent()
    const res = await POST(send('POST', { region: 'knee_left', localDate: today, value: 6 }))
    expect(res.status).toBe(200)
    expect(adminWrites).toEqual([
      { user_id: 'u1', local_date: today, region: 'knee_left', value: 6 },
    ])
    expect(userWrites).toBe(0)
    const { rating: row } = await res.json()
    expect(Object.keys(row).sort()).toEqual(
      ['created_at', 'id', 'local_date', 'region', 'updated_at', 'value'].sort()
    )
    expect(row).not.toHaveProperty('user_id')
  })

  it('ignores a user_id in the body', async () => {
    consent()
    const res = await POST(
      send('POST', { region: 'head', localDate: today, value: 2, user_id: 'u2', userId: 'u2' })
    )
    expect(res.status).toBe(200)
    expect(adminWrites[0].user_id).toBe('u1')
    expect(db.region_soreness.every((r) => r.user_id === 'u1')).toBe(true)
  })

  it('PUT and a second write on the same region and day replace the value', async () => {
    consent()
    await POST(send('POST', { region: 'head', localDate: today, value: 2 }))
    const res = await PUT(send('PUT', { region: 'head', localDate: today, value: 8 }))
    expect(res.status).toBe(200)
    expect(db.region_soreness).toHaveLength(1)
    expect(db.region_soreness[0].value).toBe(8)
  })

  it('500 with its own key when the table is missing (migration 037 not applied)', async () => {
    consent()
    failTable = { table: 'region_soreness', op: 'upsert', code: '42P01' }
    const res = await POST(send('POST', { region: 'head', localDate: today, value: 2 }))
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({
      error: 'api.bodySorenessMigrationMissing',
      code: 'db_migration_missing',
    })
  })

  it('logs ids and codes only, never a value, a region, a date or a database message', async () => {
    consent()
    await POST(send('POST', { region: 'knee_left', localDate: day(-3), value: 7 }))
    failTable = { table: 'region_soreness', op: 'upsert', code: '23514' }
    await POST(send('POST', { region: 'knee_left', localDate: day(-3), value: 7 }))
    const out = logs.join('\n')
    expect(out).toContain('u1')
    expect(out).toContain('23514')
    expect(out).not.toContain('secret')
    expect(out).not.toContain('knee_left')
    expect(out).not.toContain(day(-3))
    expect(out).not.toMatch(/"value"|value 9/)
  })
})

describe('GET /api/body/soreness', () => {
  beforeEach(() => {
    db.region_soreness.push(
      rating('u1', 'head', '2026-03-01', 2),
      rating('u1', 'knee_left', '2026-03-02', 5),
      rating('u1', 'head', '2026-03-02', 0),
      rating('u1', 'head', '2026-03-05', 9),
      rating('u2', 'head', '2026-03-02', 7)
    )
  })

  it('401 when signed out', async () => {
    authUser = null
    expect((await GET(get())).status).toBe(401)
  })

  it('returns own ratings only, newest day first then region, with the listed columns', async () => {
    const body = await (await GET(get())).json()
    expect(body.ratings.map((r: Row) => `${r.local_date} ${r.region}`)).toEqual([
      '2026-03-05 head',
      '2026-03-02 head',
      '2026-03-02 knee_left',
      '2026-03-01 head',
    ])
    for (const r of body.ratings)
      expect(Object.keys(r).sort()).toEqual(
        ['created_at', 'id', 'local_date', 'region', 'updated_at', 'value'].sort()
      )
    expect(JSON.stringify(body)).not.toContain('u2')
  })

  it('filters by from and to, both inclusive', async () => {
    const body = await (await GET(get('?from=2026-03-02&to=2026-03-02'))).json()
    expect(body.ratings).toHaveLength(2)
    expect((await (await GET(get('?from=2026-03-03'))).json()).ratings).toHaveLength(1)
    expect((await (await GET(get('?to=2026-03-01'))).json()).ratings).toHaveLength(1)
  })

  it('400 on a malformed from or to', async () => {
    for (const qs of ['?from=yesterday', '?to=2026-02-31', '?from=2026-3-1']) {
      const res = await GET(get(qs))
      expect(res.status).toBe(400)
    }
  })

  it('reads the table without a consent (read-only map for an athlete without consent)', async () => {
    expect((await GET(get())).status).toBe(200)
  })

  it('500 with an i18n key when the read fails, and logs the code only', async () => {
    failTable = { table: 'region_soreness', op: 'select', code: '42501' }
    const res = await GET(get())
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.bodySorenessFailed')
    expect(logs.join('')).toContain('42501')
    expect(logs.join('')).not.toContain('secret')
  })
})

describe('DELETE /api/body/soreness', () => {
  const uuid1 = '11111111-1111-4111-8111-111111111111'
  const uuid2 = '22222222-2222-4222-8222-222222222222'
  beforeEach(() => {
    db.region_soreness.push(
      rating('u1', 'head', '2026-03-01', 2, uuid1),
      rating('u1', 'head', '2026-03-02', 3),
      rating('u2', 'head', '2026-03-01', 7, uuid2)
    )
  })

  it('401 when signed out', async () => {
    authUser = null
    expect((await DELETE(del(`?id=${uuid1}`))).status).toBe(401)
    expect(db.region_soreness).toHaveLength(3)
  })

  it('deletes one rating by id', async () => {
    const res = await DELETE(del(`?id=${uuid1}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ deleted: 1 })
    expect(db.region_soreness).toHaveLength(2)
  })

  it('deletes one rating by region and date, leaving the other days', async () => {
    const res = await DELETE(del('?region=head&localDate=2026-03-02'))
    expect(res.status).toBe(200)
    expect(db.region_soreness.map((r) => r.id)).toEqual([uuid1, uuid2])
  })

  it('404 for another athlete id, and it stays', async () => {
    const res = await DELETE(del(`?id=${uuid2}`))
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('api.bodySorenessNotFound')
    expect(db.region_soreness.some((r) => r.id === uuid2)).toBe(true)
  })

  it('404 for an unknown id, a malformed id, an unknown region, and a day with no rating', async () => {
    for (const qs of [
      '?id=33333333-3333-4333-8333-333333333333',
      '?id=not-a-uuid',
      '?region=knee&localDate=2026-03-01',
      '?region=knee_left&localDate=2026-03-01',
    ]) {
      expect((await DELETE(del(qs))).status, qs).toBe(404)
    }
    expect(db.region_soreness).toHaveLength(3)
  })

  it('400 without a target or with a bad date', async () => {
    for (const qs of ['', '?region=head', '?localDate=2026-03-01', '?region=head&localDate=x']) {
      expect((await DELETE(del(qs))).status, qs).toBe(400)
    }
  })

  it('does not need a consent: the athlete can always delete own ratings', async () => {
    expect((await DELETE(del(`?id=${uuid1}`))).status).toBe(200)
  })

  it('500 with an i18n key when the delete fails', async () => {
    failTable = { table: 'region_soreness', op: 'delete', code: '57014' }
    const res = await DELETE(del(`?id=${uuid1}`))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.bodySorenessFailed')
  })
})
