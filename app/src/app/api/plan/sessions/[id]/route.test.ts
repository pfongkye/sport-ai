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

import { DELETE, PATCH } from './route'

const session = (over: Record<string, unknown> = {}) => ({
  id: 's1', plan_id: 'p1', user_id: 'u1', scheduled_date: '2026-10-20', status: 'pending', completed_activity_id: null, ...over,
})
const call = (id: string) =>
  DELETE(new Request('http://x/api', { method: 'DELETE' }), { params: Promise.resolve({ id }) })

describe('DELETE /api/plan/sessions/[id]', () => {
  beforeEach(() => {
    current = makeFakeSupabase({ rlsUserId: 'u1', tables: { planned_sessions: [session(), session({ id: 's2', status: 'completed', completed_activity_id: 'a1' })] } })
    authUser = { id: 'u1' }
  })

  it('401 when signed out and nothing is deleted', async () => {
    authUser = null
    expect((await call('s1')).status).toBe(401)
    expect(current!.tables.planned_sessions).toHaveLength(2)
  })

  it('200 and removes only that session', async () => {
    const res = await call('s1')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ sessionId: 's1', date: '2026-10-20' })
    expect(current!.tables.planned_sessions.map((s) => s.id)).toEqual(['s2'])
  })

  it('404 for an unknown id or another user\'s session (RLS)', async () => {
    expect((await call('nope')).status).toBe(404)
    authUser = { id: 'u2' }
    expect((await call('s1')).status).toBe(404)
    expect(current!.tables.planned_sessions).toHaveLength(2)
  })

  it('409 for a completed session', async () => {
    expect((await call('s2')).status).toBe(409)
    expect(current!.tables.planned_sessions).toHaveLength(2)
  })
})

describe('PATCH /api/plan/sessions/[id]', () => {
  const upcoming = (over: Record<string, unknown> = {}) =>
    session({ scheduled_date: '2099-01-05', sport_type: 'run', session_type: 'tempo', description: 'Old', target_distance_m: null, target_duration_s: null, target_hr_zone: null, ...over })
  const patch = (id: string, body: unknown) =>
    PATCH(new Request('http://x/api', { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body) }), {
      params: Promise.resolve({ id }),
    })

  beforeEach(() => {
    current = makeFakeSupabase({
      rlsUserId: 'u1',
      tables: { planned_sessions: [upcoming(), upcoming({ id: 's2', status: 'completed', completed_activity_id: 'a1' })] },
    })
    authUser = { id: 'u1' }
  })

  it('401 when signed out and nothing changes', async () => {
    authUser = null
    expect((await patch('s1', { title: 'x' })).status).toBe(401)
    expect(current!.tables.planned_sessions[0].session_type).toBe('tempo')
  })

  it('200 with the saved values: sport, title and description', async () => {
    const res = await patch('s1', { sportType: 'football', title: 'Five-a-side', description: 'With the team' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      sessionId: 's1', sportType: 'football', title: 'Five-a-side', description: 'With the team',
      targetDistanceM: null, targetDurationS: null, targetHrZone: null, completed: false,
    })
    expect(current!.tables.planned_sessions[0]).toMatchObject({ sport_type: 'football', session_type: 'Five-a-side', description: 'With the team' })
  })

  it('200 when changing the targets', async () => {
    const res = await patch('s1', { targetDistanceM: 14000, targetDurationS: 4603, targetHrZone: 3 })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ targetDistanceM: 14000, targetDurationS: 4603, targetHrZone: 3 })
    expect(current!.tables.planned_sessions[0]).toMatchObject({ target_distance_m: 14000, target_duration_s: 4603, target_hr_zone: 3 })
  })

  it('400 for targets out of range', async () => {
    expect((await patch('s1', { targetDistanceM: 0 })).status).toBe(400)
    expect((await patch('s1', { targetDurationS: 100000 })).status).toBe(400)
    expect((await patch('s1', { targetHrZone: 7 })).status).toBe(400)
  })

  it('400 for invalid JSON, an empty body and a bad sport', async () => {
    expect((await patch('s1', '{nope')).status).toBe(400)
    expect((await patch('s1', {})).status).toBe(400)
    expect((await patch('s1', { sportType: 'swim' })).status).toBe(400)
    expect(current!.tables.planned_sessions[0].sport_type).toBe('run')
  })

  it("404 for an unknown id or another user's session (RLS)", async () => {
    expect((await patch('nope', { title: 'x' })).status).toBe(404)
    authUser = { id: 'u2' }
    expect((await patch('s1', { title: 'x' })).status).toBe(404)
    expect(current!.tables.planned_sessions[0].session_type).toBe('tempo')
  })

  it('409 for a completed session', async () => {
    expect((await patch('s2', { title: 'x' })).status).toBe(409)
  })

  it('409 for a past session', async () => {
    current = makeFakeSupabase({ rlsUserId: 'u1', tables: { planned_sessions: [upcoming({ scheduled_date: '2020-01-01' })] } })
    expect((await patch('s1', { title: 'x' })).status).toBe(409)
  })
})
