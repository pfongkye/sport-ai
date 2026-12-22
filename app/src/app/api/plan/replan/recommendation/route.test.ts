import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'

let user: { id: string } | null = { id: 'u1' }
type Fake = ReturnType<typeof makeFakeSupabase>
let client: Fake['client']
let tables: Fake['tables']

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: (t: string) => (client as Fake['client']).from(t),
  }),
}))
vi.mock('@/lib/plan/session-guard', () => ({ getAthleteToday: async () => '2026-10-14' }))

import { GET, POST } from './route'

const req = () => new Request('http://x/api/plan/replan/recommendation')

beforeEach(() => {
  user = { id: 'u1' }
  ;({ client, tables } = makeFakeSupabase({
    tables: {
      weekly_agent_runs: [
        {
          user_id: 'u1',
          week_start: '2026-10-12',
          status: 'succeeded',
          preview: { changes: [{ sessionId: 's' }] },
          seen_at: null,
        },
        {
          user_id: 'u2',
          week_start: '2026-10-12',
          status: 'succeeded',
          preview: { changes: [] },
          seen_at: null,
        },
      ],
    },
  }))
})

describe('GET /api/plan/replan/recommendation', () => {
  it('401 when signed out', async () => {
    user = null
    expect((await GET(req())).status).toBe(401)
    expect((await POST(req())).status).toBe(401)
  })

  it("returns the athlete's own run for the current week", async () => {
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      run: { weekStart: '2026-10-12', preview: { changes: [{ sessionId: 's' }] }, seen: false },
    })
  })

  it('returns null when there is no run for this athlete and week', async () => {
    user = { id: 'u3' }
    expect(await (await GET(req())).json()).toEqual({ run: null })
  })

  it('POST marks only the own current-week run as seen', async () => {
    expect((await POST(req())).status).toBe(200)
    const rows = tables.weekly_agent_runs as { user_id: string; seen_at: string | null }[]
    expect(rows.find((r) => r.user_id === 'u1')!.seen_at).not.toBeNull()
    expect(rows.find((r) => r.user_id === 'u2')!.seen_at).toBeNull()
    expect((await (await GET(req())).json()).run.seen).toBe(true)
  })
})
