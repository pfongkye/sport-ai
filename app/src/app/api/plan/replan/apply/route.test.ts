import { beforeEach, describe, expect, it, vi } from 'vitest'

let user: { id: string } | null = { id: 'u1' }
const apply = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
}))
vi.mock('@/lib/i18n/server', () => ({ getLocale: async () => 'en' }))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number, extra?: object) =>
      NextResponse.json({ error: key, ...extra }, { status }),
  }
})
vi.mock('@/lib/plan/replan', async () => {
  const actual = await vi.importActual<typeof import('@/lib/plan/replan')>('@/lib/plan/replan')
  return { ...actual, applyReplan: (...a: unknown[]) => apply(...a) }
})

import { POST } from './route'
import { ReplanError } from '@/lib/plan/replan'

const post = (body: unknown, raw = false) =>
  POST(
    new Request('http://x/api/plan/replan/apply', {
      method: 'POST',
      body: raw ? (body as string) : JSON.stringify(body),
    })
  )
const change = {
  sessionId: 's1',
  change: 'move',
  newDate: '2026-10-15',
  reason: 'rain',
  extra: 'ignored',
}

beforeEach(() => {
  user = { id: 'u1' }
  apply.mockReset().mockResolvedValue({ applied: [{ sessionId: 's1' }], rejected: [] })
})

describe('POST /api/plan/replan/apply', () => {
  it('401 when signed out', async () => {
    user = null
    expect((await post({ weekStart: '2026-10-12', changes: [change] })).status).toBe(401)
    expect(apply).not.toHaveBeenCalled()
  })

  it('400 on bad JSON, missing week, empty, oversized or malformed changes', async () => {
    expect((await post('{', true)).status).toBe(400)
    expect((await post({ changes: [change] })).status).toBe(400)
    expect((await post({ weekStart: '2026-10-12', changes: [] })).status).toBe(400)
    expect((await post({ weekStart: '2026-10-12', changes: Array(21).fill(change) })).status).toBe(
      400
    )
    expect(
      (await post({ weekStart: '2026-10-12', changes: [{ sessionId: 's1', change: 'delete' }] }))
        .status
    ).toBe(400)
    expect((await post({ weekStart: '2026-10-12', changes: [{ change: 'rest' }] })).status).toBe(
      400
    )
    expect(apply).not.toHaveBeenCalled()
  })

  it('passes only the known fields to the service and returns its outcome', async () => {
    const res = await post({ weekStart: '2026-10-12', changes: [change] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ applied: [{ sessionId: 's1' }], rejected: [] })
    expect(apply.mock.calls[0][2].changes[0]).toEqual({
      sessionId: 's1',
      change: 'move',
      newDate: '2026-10-15',
      targetDistanceM: null,
      targetDurationS: null,
      reason: 'rain',
    })
  })

  it('maps no plan to 404 and unexpected errors to 500', async () => {
    apply.mockRejectedValueOnce(new ReplanError('NO_PLAN', 'x'))
    expect((await post({ weekStart: '2026-10-12', changes: [change] })).status).toBe(404)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    apply.mockRejectedValueOnce(new Error('boom'))
    expect((await post({ weekStart: '2026-10-12', changes: [change] })).status).toBe(500)
  })
})
