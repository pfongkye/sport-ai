import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'

let current: ReturnType<typeof makeFakeSupabase> | null = null
let authUser: { id: string } | null = null
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    ...(current!.client as object),
    auth: { getUser: async () => ({ data: { user: authUser } }) },
  }),
}))

import { PATCH } from './route'

const manual = {
  id: 'a1', user_id: 'u1', source: 'manual', sport_type: 'gym', started_at: '2026-10-20T10:00:00.000Z',
  duration_s: 3600, distance_m: null, avg_pace_s_per_km: null, title: null, notes: 'Long description of the session',
}
const strava = { ...manual, id: 'a2', source: 'strava', sport_type: 'run', duration_s: 3000, distance_m: 10000, avg_pace_s_per_km: 300 }

const patch = (id: string, body: unknown) =>
  PATCH(new Request('http://x/api', { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })
const row = (id: string) => current!.tables.activities.find((r) => r.id === id)!

describe('PATCH /api/activities/[id]', () => {
  beforeEach(() => {
    current = makeFakeSupabase({ rlsUserId: 'u1', tables: { activities: [manual, strava] } })
    authUser = { id: 'u1' }
  })

  it('401 when signed out', async () => {
    authUser = null
    expect((await patch('a1', { title: 'x' })).status).toBe(401)
    expect(row('a1').title).toBeNull()
  })

  it('updates title, description, date and duration of a manual activity', async () => {
    const res = await patch('a1', {
      title: '  Leg day ', notes: 'Felt strong', started_at: '2026-10-21T08:30:00Z', duration_s: 4500,
    })
    expect(res.status).toBe(200)
    expect(row('a1')).toMatchObject({
      title: 'Leg day', notes: 'Felt strong', started_at: '2026-10-21T08:30:00.000Z', duration_s: 4500,
    })
    expect((await res.json()).activity.title).toBe('Leg day')
  })

  it('a key that is absent stays, null or blank clears', async () => {
    await patch('a1', { title: 'Leg day' })
    await patch('a1', { notes: '   ' })
    expect(row('a1')).toMatchObject({ title: 'Leg day', notes: null })
    await patch('a1', { title: null })
    expect(row('a1').title).toBeNull()
  })

  it('recomputes the average pace when distance or time changes', async () => {
    await patch('a1', { distance_m: 10000, duration_s: 3000 })
    expect(row('a1').avg_pace_s_per_km).toBe(300)
    await patch('a1', { distance_m: null })
    expect(row('a1').avg_pace_s_per_km).toBeNull()
  })

  it('imported activities accept title, notes, sport and date but not measured values', async () => {
    expect((await patch('a2', { title: 'Tempo', notes: 'n', sport_type: 'cycle', rpe: 7 })).status).toBe(200)
    expect(row('a2')).toMatchObject({ title: 'Tempo', sport_type: 'cycle', rpe: 7 })
    const res = await patch('a2', { duration_s: 10 })
    expect(res.status).toBe(400)
    expect(row('a2').duration_s).toBe(3000)
  })

  it('400 for invalid input and nothing is written', async () => {
    for (const body of [
      {}, { title: 'x'.repeat(121) }, { title: 5 }, { sport_type: 'swim' }, { started_at: 'yesterday' },
      { duration_s: 0 }, { avg_hr_bpm: 900 }, { rpe: 11 }, { user_id: 'u2' }, { source: 'manual' }, [],
    ]) {
      expect((await patch('a1', body)).status, JSON.stringify(body)).toBe(400)
    }
    expect(row('a1')).toMatchObject({ title: null, duration_s: 3600, user_id: 'u1' })
  })

  it('400 for a body that is not JSON', async () => {
    const res = await PATCH(new Request('http://x/api', { method: 'PATCH', body: 'nope' }), { params: Promise.resolve({ id: 'a1' }) })
    expect(res.status).toBe(400)
  })

  it('404 for an unknown id or another user\'s activity (RLS)', async () => {
    expect((await patch('nope', { title: 'x' })).status).toBe(404)
    authUser = { id: 'u2' }
    expect((await patch('a1', { title: 'x' })).status).toBe(404)
    expect(row('a1').title).toBeNull()
  })
})
