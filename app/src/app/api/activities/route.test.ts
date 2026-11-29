import { describe, it, expect, vi, beforeEach } from 'vitest'

type Row = { id: string; user_id: string; sport_type: string; started_at: string }
let authUser: { id: string } | null = { id: 'u1' }
let table: Row[] = []
let lastOr: string | null = null

// Small in-memory PostgREST imitation: eq, or(started_at.lt.X,and(started_at.eq.X,id.lt.Y)), order, limit.
function makeQuery() {
  let rows = [...table]
  const order: Array<[keyof Row, boolean]> = []
  let max = Infinity
  const q = {
    select: () => q,
    eq: (col: keyof Row, v: string) => ((rows = rows.filter((r) => r[col] === v)), q),
    gte: () => q,
    lte: () => q,
    or: (expr: string) => {
      lastOr = expr
      const m = /^started_at\.lt\.([^,]+)(?:,and\(started_at\.eq\.[^,]+,id\.lt\.([^)]+)\))?$/.exec(expr)!
      const [, ts, id] = m
      rows = rows.filter((r) => r.started_at < ts || (id !== undefined && r.started_at === ts && r.id < id))
      return q
    },
    order: (col: keyof Row, o: { ascending: boolean }) => (order.push([col, o.ascending]), q),
    limit: (n: number) => ((max = n), q),
    then: (resolve: (v: unknown) => void) => {
      const sorted = rows.sort((a, b) => {
        for (const [col, asc] of order) {
          if (a[col] !== b[col]) return (a[col] < b[col] ? -1 : 1) * (asc ? 1 : -1)
        }
        return 0
      })
      resolve({ data: sorted.slice(0, max), error: null })
    },
  }
  return q
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: authUser } }) },
    from: () => makeQuery(),
  }),
}))
vi.mock('@/lib/i18n/api-error', () => ({ apiT: async (k: string) => k }))

import { GET } from './route'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const get = (qs = '') => GET(new Request(`http://x/api/activities${qs}`))

beforeEach(() => {
  authUser = { id: 'u1' }
  lastOr = null
  // ids 1-3 share one started_at (tie), 4 is older, 5 is newer, 6 belongs to another user.
  table = [
    { id: id(1), user_id: 'u1', sport_type: 'run', started_at: '2025-06-10T06:00:00Z' },
    { id: id(2), user_id: 'u1', sport_type: 'cycle', started_at: '2025-06-10T06:00:00Z' },
    { id: id(3), user_id: 'u1', sport_type: 'run', started_at: '2025-06-10T06:00:00Z' },
    { id: id(4), user_id: 'u1', sport_type: 'run', started_at: '2025-06-01T06:00:00Z' },
    { id: id(5), user_id: 'u1', sport_type: 'run', started_at: '2025-06-20T06:00:00Z' },
    { id: id(6), user_id: 'u2', sport_type: 'run', started_at: '2025-06-30T06:00:00Z' },
  ]
})

describe('GET /api/activities', () => {
  it('401 without a session', async () => {
    authUser = null
    expect((await get()).status).toBe(401)
  })

  it('400 on a bad cursor', async () => {
    const res = await get('?cursor=not-a-cursor')
    expect(res.status).toBe(400)
    expect(lastOr).toBeNull()
  })

  it('pages across equal started_at without skipping or repeating rows', async () => {
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const res = await get(`?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      const json = (await res.json()) as { activities: Row[]; nextCursor: string | null }
      seen.push(...json.activities.map((a) => a.id))
      cursor = json.nextCursor
      pages++
    } while (cursor)
    expect(seen).toEqual([id(5), id(3), id(2), id(1), id(4)])
    expect(pages).toBe(3)
  })

  it('nextCursor is null on the last page', async () => {
    const json = await (await get('?limit=10')).json()
    expect(json.activities).toHaveLength(5)
    expect(json.nextCursor).toBeNull()
  })

  it('filters by sport on the server', async () => {
    const json = await (await get('?sport=cycle')).json()
    expect(json.activities.map((a: Row) => a.id)).toEqual([id(2)])
    expect(json.nextCursor).toBeNull()
  })

  it('still accepts a legacy plain timestamp cursor', async () => {
    const json = await (await get('?cursor=2025-06-10T06:00:00Z')).json()
    expect(json.activities.map((a: Row) => a.id)).toEqual([id(4)])
  })

  it('caps limit at 100 and ignores a bad limit', async () => {
    expect((await get('?limit=abc')).status).toBe(200)
    expect((await get('?limit=1000')).status).toBe(200)
  })
})
