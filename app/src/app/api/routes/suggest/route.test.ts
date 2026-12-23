import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const suggestRoute = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'test@example.com' } } }) },
  }),
}))
vi.mock('@/lib/integrations/ors/suggest', async (orig) => ({
  ...(await orig<typeof import('@/lib/integrations/ors/suggest')>()),
  suggestRoute: (...a: unknown[]) => suggestRoute(...a),
}))

import { POST } from './route'

const req = () =>
  new Request('http://x/api/routes/suggest', {
    method: 'POST',
    body: JSON.stringify({ distanceKm: 8, terrain: 'flat', placeText: 'Secret Street 12' }),
  })

let errSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('POST /api/routes/suggest failure logging', () => {
  it('logs the failure and keeps the response unchanged', async () => {
    suggestRoute.mockImplementationOnce(async (_s, _u, opts) => {
      opts.trace.stage = 'cache_insert'
      throw new Error('Failed to save suggested route: nope', { cause: { code: '42P01' } })
    })
    const res = await POST(req())
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Failed to save suggested route: nope' })
    const out = errSpy.mock.calls[0][0] as string
    expect(JSON.parse(out)).toMatchObject({
      event: 'route_suggest_failed',
      stage: 'cache_insert',
      userId: 'u1',
    })
    expect(out).not.toContain('Secret Street')
  })

  it('keeps the mapped status for sentinels', async () => {
    suggestRoute.mockRejectedValueOnce(new Error('ORS_TIMEOUT'))
    const res = await POST(req())
    expect(res.status).toBe(504)
    expect(await res.json()).toEqual({ error: 'Routing timed out. Try again.' })
  })
})
