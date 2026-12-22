import { beforeEach, describe, expect, it, vi } from 'vitest'

let user: { id: string } | null = { id: 'u1' }
const preview = vi.fn()
const configured = vi.fn(() => false)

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
vi.mock('@/lib/ai/provider', () => ({
  resolveUserAISettings: async () => ({ settings: null, userApiKey: null }),
  isAiConfigured: () => configured(),
  modelForRole: () => ({ provider: 'openai', modelId: 'm' }),
}))
vi.mock('@/lib/ai/agents/habits', () => ({
  buildHabitsAgent: () => ({}),
  agentProposer: () => async () => ({ summary: null, items: [] }),
}))
vi.mock('@/lib/plan/replan', async () => {
  const actual = await vi.importActual<typeof import('@/lib/plan/replan')>('@/lib/plan/replan')
  return { ...actual, previewReplan: (...a: unknown[]) => preview(...a) }
})

import { POST } from './route'
import { ReplanError } from '@/lib/plan/replan'

const post = (body: unknown, raw = false) =>
  POST(
    new Request('http://x/api/plan/replan', {
      method: 'POST',
      body: raw ? (body as string) : JSON.stringify(body),
    })
  )

beforeEach(() => {
  user = { id: 'u1' }
  preview.mockReset().mockResolvedValue({ changes: [], source: 'fallback' })
  configured.mockReturnValue(false)
})

describe('POST /api/plan/replan', () => {
  it('401 when signed out', async () => {
    user = null
    expect((await post({ weekStart: '2026-10-12' })).status).toBe(401)
    expect(preview).not.toHaveBeenCalled()
  })

  it('400 on invalid JSON and on a missing week', async () => {
    expect((await post('{nope', true)).status).toBe(400)
    const res = await post({})
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('WEEK_INVALID')
  })

  it('uses the deterministic fallback when AI is not configured, the agent when it is', async () => {
    await post({ weekStart: '2026-10-12', mood: 2, energy: 3, soreness: 4, notes: 'x' })
    expect(preview.mock.calls[0][2]).toMatchObject({
      weekStart: '2026-10-12',
      mood: 2,
      energy: 3,
      soreness: 4,
      notes: 'x',
    })
    expect(preview.mock.calls[0][3].propose).toBeNull()
    configured.mockReturnValue(true)
    await post({ weekStart: '2026-10-12' })
    expect(typeof preview.mock.calls[1][3].propose).toBe('function')
  })

  it('maps service errors to 404 and 400, anything else to 500', async () => {
    preview.mockRejectedValueOnce(new ReplanError('NO_PLAN', 'x'))
    expect((await post({ weekStart: '2026-10-12' })).status).toBe(404)
    preview.mockRejectedValueOnce(new ReplanError('WEEK_INVALID', 'x'))
    expect((await post({ weekStart: '2026-10-12' })).status).toBe(400)
    preview.mockRejectedValueOnce(new ReplanError('CHECKIN_INVALID', 'x'))
    expect((await post({ weekStart: '2026-10-12' })).status).toBe(400)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    preview.mockRejectedValueOnce(new Error('boom'))
    expect((await post({ weekStart: '2026-10-12' })).status).toBe(500)
  })
})
