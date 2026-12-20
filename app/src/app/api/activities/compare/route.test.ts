import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { syntheticRun } from '@/lib/ai/analyst/__fixtures__/synthetic-run'

let authUser: { id: string } | null = { id: 'u1' }
let db: ReturnType<typeof makeFakeSupabase>

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: authUser } }) }, from: (t: string) => (db.client as unknown as { from: (t: string) => unknown }).from(t) }),
}))

import { GET } from './route'
import { GET as GET_CANDIDATES } from './candidates/route'

const id = (n: number) => `550e8400-e29b-41d4-a716-${String(n).padStart(12, '0')}`
const row = (n: number, userId = 'u1') => ({ id: id(n), user_id: userId, sport_type: 'run', started_at: `2026-05-0${n}T08:00:00.000Z`, distance_m: 600, duration_s: 150, avg_hr_bpm: 150, notes: null, raw_data: null })
const get = (qs: string) => GET(new Request(`http://x/api/activities/compare${qs}`))
const getCandidates = (qs: string) => GET_CANDIDATES(new Request(`http://x/api/activities/compare/candidates${qs}`))

beforeEach(() => {
  authUser = { id: 'u1' }
  const fast = syntheticRun([{ seconds: 150, speed: 4, hr: 150 }])
  const slow = syntheticRun([{ seconds: 200, speed: 3, hr: 150 }])
  db = makeFakeSupabase({
    tables: {
      activities: [row(1), row(2), row(3, 'u2')],
      activity_streams: [
        { activity_id: id(1), user_id: 'u1', stream_type: 'latlng', data: fast.latlng },
        { activity_id: id(2), user_id: 'u1', stream_type: 'latlng', data: slow.latlng },
      ],
    },
  })
})

describe('GET /api/activities/compare', () => {
  it('401 without a session', async () => {
    authUser = null
    expect((await get(`?ids=${id(1)},${id(2)}`)).status).toBe(401)
  })

  it('400 for too few, too many and invalid ids', async () => {
    expect((await get('')).status).toBe(400)
    expect((await get(`?ids=${id(1)}`)).status).toBe(400)
    expect((await get(`?ids=${id(1)},x`)).status).toBe(400)
    expect((await get(`?ids=${[1, 2, 3, 4, 5, 6, 7].map(id).join(',')}`)).status).toBe(400)
  })

  it('404 for an unknown run and for a run of another athlete', async () => {
    expect((await get(`?ids=${id(1)},${id(9)}`)).status).toBe(404)
    expect((await get(`?ids=${id(1)},${id(3)}`)).status).toBe(404)
  })

  it('returns the comparison, reference first, in the athlete units', async () => {
    const res = await get(`?ids=${id(2)},${id(1)}`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.runs.map((r: { id: string }) => r.id)).toEqual([id(2), id(1)])
    expect(body.summary.rows).toHaveLength(2)
    expect(body.splits.rows.map((r: { cells: { index: string } }) => r.cells.index)).toEqual(['1 (600 m)']) // one short split
    expect(body.fastest.map((f: { lengthM: number }) => f.lengthM)).toEqual([400])
    expect(body.curves.gapS[1][body.curves.gapS[1].length - 1]).toBeLessThan(0) // faster than the reference
    expect(body.notCompared).toEqual([])
  })
})

describe('GET /api/activities/compare/candidates', () => {
  it('401, 400 and 404', async () => {
    expect((await getCandidates(`?activityId=${id(1)}`).then((r) => r.status))).toBe(200)
    expect((await getCandidates('?activityId=nope')).status).toBe(400)
    expect((await getCandidates(`?activityId=${id(3)}`)).status).toBe(404)
    authUser = null
    expect((await getCandidates(`?activityId=${id(1)}`)).status).toBe(401)
  })

  it('lists the other runs of the athlete', async () => {
    const body = await (await getCandidates(`?activityId=${id(1)}`)).json()
    expect(body.reference.id).toBe(id(1))
    expect(body.candidates.map((c: { id: string }) => c.id)).toEqual([id(2)])
  })
})
