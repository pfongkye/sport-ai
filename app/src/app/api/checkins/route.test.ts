import { describe, it, expect, vi, beforeEach } from 'vitest'

type Row = Record<string, unknown>
let rows: Row[] = []
let authUser: { id: string } | null = null

/** Minimal stand-in for the supabase chain used by lib/checkins/store (upsert + select). */
function fakeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: authUser } }) },
    from: () => {
      const filters: ((r: Row) => boolean)[] = []
      let upserted: Row | null = null
      const q: Record<string, unknown> = {
        upsert(row: Row) {
          const i = rows.findIndex((r) => r.user_id === row.user_id && r.date === row.date)
          if (i >= 0) rows[i] = { ...rows[i], ...row }
          else rows.push({ ...row })
          upserted = rows[i >= 0 ? i : rows.length - 1]
          return q
        },
        select: () => q,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        gte: (c: string, v: string) => (filters.push((r) => (r[c] as string) >= v), q),
        lte: (c: string, v: string) => (filters.push((r) => (r[c] as string) <= v), q),
        order: () => q,
        single: async () => ({ data: upserted, error: null }),
        then: (res: (v: unknown) => unknown) =>
          res({ data: rows.filter((r) => filters.every((f) => f(r))), error: null }),
      }
      return q
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fakeClient() }))
vi.mock('@/lib/plan/request-timezone', () => ({ readTzCookie: async () => 'UTC' }))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }),
  }
})

import { GET, POST } from './route'

const today = new Date().toISOString().slice(0, 10)
const post = (body: unknown, raw = false) =>
  new Request('http://x/api/checkins', {
    method: 'POST',
    body: raw ? (body as string) : JSON.stringify(body),
  })
const valid = { mood: 4, energy: 3, soreness: 2 }

beforeEach(() => {
  rows = []
  authUser = { id: 'u1' }
})

describe('POST /api/checkins', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await POST(post(valid))).status).toBe(401)
    expect(rows).toHaveLength(0)
  })

  it('400 on invalid JSON and invalid values', async () => {
    expect((await POST(post('{nope', true))).status).toBe(400)
    for (const bad of [
      { ...valid, mood: 0 },
      { ...valid, energy: 6 },
      { ...valid, soreness: 2.5 },
      { ...valid, mood: '3' },
      { mood: 3, energy: 3 },
      { ...valid, sleep_h: 30 },
      { ...valid, sleep_h: 'lots' },
      { ...valid, notes: 'x'.repeat(501) },
      { ...valid, date: '2026-02-31' },
      { ...valid, date: '2999-01-01' },
    ]) {
      expect((await POST(post(bad))).status, JSON.stringify(bad)).toBe(400)
    }
    expect(rows).toHaveLength(0)
  })

  it('stores a check-in for today by default', async () => {
    const res = await POST(post({ ...valid, sleep_h: 7.25, notes: '  tired legs ' }))
    expect(res.status).toBe(200)
    expect(rows).toEqual([
      expect.objectContaining({
        user_id: 'u1',
        date: today,
        mood: 4,
        sleep_h: 7.3,
        notes: 'tired legs',
      }),
    ])
  })

  it('upsert is idempotent per date', async () => {
    await POST(post({ ...valid, date: today }))
    await POST(post({ ...valid, date: today }))
    expect(rows).toHaveLength(1)
    await POST(post({ ...valid, date: today, mood: 1 }))
    expect(rows).toHaveLength(1)
    expect(rows[0].mood).toBe(1)
    await POST(post({ ...valid, date: '2020-01-01' }))
    expect(rows).toHaveLength(2)
  })
})

describe('GET /api/checkins', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await GET(new Request('http://x/api/checkins'))).status).toBe(401)
  })

  it('returns only the caller rows within the window', async () => {
    rows = [
      { user_id: 'u1', date: today, mood: 3, energy: 3, soreness: 3 },
      { user_id: 'u1', date: '2020-01-01', mood: 3, energy: 3, soreness: 3 },
      { user_id: 'u2', date: today, mood: 1, energy: 1, soreness: 1 },
    ]
    const body = await (await GET(new Request('http://x/api/checkins?days=7'))).json()
    expect(body.checkins).toHaveLength(1)
    expect(body.checkins[0].user_id).toBe('u1')
  })
})
