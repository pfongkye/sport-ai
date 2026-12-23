import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextResponse } from 'next/server'

/**
 * Every handler under /api/nutrition and /api/routes must answer 404 featureUnavailable for an
 * athlete who is not on the feature's email list, before touching any data. When listed, the
 * guard must not be what answers (the handler may still fail on the stub client, that is fine).
 */
let email: string | null = 'off@example.com'
vi.mock('@/lib/supabase/server', () => {
  const client = () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u1', email } } }) },
    from: () => {
      throw new Error('stub: data must not be reached when the feature is off')
    },
  })
  return { createClient: async () => client(), createAdminClient: async () => client() }
})
vi.mock('@/lib/i18n/api-error', () => ({
  apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }),
  apiLocale: async () => 'en',
  apiT: async (k: string) => k,
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}))

const ID = '00000000-0000-4000-8000-000000000001'
const req = (method = 'GET', url = `http://x/?ids=${ID}&id=${ID}`) =>
  new Request(url, { method, body: method === 'GET' ? undefined : '{}', headers: { 'content-type': 'application/json' } })
const params = { params: Promise.resolve({ id: ID }) }

type H = (r: Request, c?: unknown) => Promise<Response>
const CASES: Array<[string, feature: 'nutrition' | 'routes', () => Promise<H>, string]> = [
  ['nutrition/analyze POST', 'nutrition', async () => (await import('./nutrition/analyze/route')).POST as H, 'POST'],
  ['nutrition/favorites GET', 'nutrition', async () => (await import('./nutrition/favorites/route')).GET as H, 'GET'],
  ['nutrition/image GET', 'nutrition', async () => (await import('./nutrition/image/route')).GET as H, 'GET'],
  ['nutrition/image/[id] GET', 'nutrition', async () => (await import('./nutrition/image/[id]/route')).GET as H, 'GET'],
  ['nutrition/like POST', 'nutrition', async () => (await import('./nutrition/like/route')).POST as H, 'POST'],
  ['nutrition/like DELETE', 'nutrition', async () => (await import('./nutrition/like/route')).DELETE as H, 'DELETE'],
  ['nutrition/log POST', 'nutrition', async () => (await import('./nutrition/log/route')).POST as H, 'POST'],
  ['nutrition/log GET', 'nutrition', async () => (await import('./nutrition/log/route')).GET as H, 'GET'],
  ['nutrition/log DELETE', 'nutrition', async () => (await import('./nutrition/log/route')).DELETE as H, 'DELETE'],
  ['nutrition/preferences GET', 'nutrition', async () => (await import('./nutrition/preferences/route')).GET as H, 'GET'],
  ['nutrition/preferences PUT', 'nutrition', async () => (await import('./nutrition/preferences/route')).PUT as H, 'PUT'],
  ['nutrition/skip POST', 'nutrition', async () => (await import('./nutrition/skip/route')).POST as H, 'POST'],
  ['nutrition/today GET', 'nutrition', async () => (await import('./nutrition/today/route')).GET as H, 'GET'],
  ['nutrition/translations GET', 'nutrition', async () => (await import('./nutrition/translations/route')).GET as H, 'GET'],
  ['routes GET', 'routes', async () => (await import('./routes/route')).GET as H, 'GET'],
  ['routes/[id] GET', 'routes', async () => (await import('./routes/[id]/route')).GET as H, 'GET'],
  ['routes/suggest POST', 'routes', async () => (await import('./routes/suggest/route')).POST as H, 'POST'],
]

async function call(h: H, method: string): Promise<Response | null> {
  try {
    return await h(req(method), params)
  } catch {
    return null // reached the (stubbed) data layer: the guard let it through
  }
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe.each(CASES)('%s', (_name, feature, load, method) => {
  const envVar = feature === 'nutrition' ? 'FEATURE_NUTRITION_EMAILS' : 'FEATURE_ROUTES_EMAILS'

  it('404 featureUnavailable for an email that is not listed', async () => {
    vi.stubEnv(envVar, 'on@example.com')
    email = 'off@example.com'
    const res = await call(await load(), method)
    expect(res?.status).toBe(404)
    expect(await res!.json()).toEqual({ error: 'api.featureUnavailable' })
  })

  it('404 when the list is unset (fail closed)', async () => {
    vi.stubEnv(envVar, '')
    email = 'on@example.com'
    expect((await call(await load(), method))?.status).toBe(404)
  })

  it('is not stopped by the guard for a listed email', async () => {
    vi.stubEnv(envVar, 'ON@example.com')
    email = 'on@example.com'
    const res = await call(await load(), method)
    if (res) expect(await res.clone().json().catch(() => ({}))).not.toEqual({ error: 'api.featureUnavailable' })
  })

  it('the other feature list does not unlock this one', async () => {
    vi.stubEnv(envVar, '')
    vi.stubEnv(feature === 'nutrition' ? 'FEATURE_ROUTES_EMAILS' : 'FEATURE_NUTRITION_EMAILS', 'on@example.com')
    email = 'on@example.com'
    expect((await call(await load(), method))?.status).toBe(404)
  })
})
