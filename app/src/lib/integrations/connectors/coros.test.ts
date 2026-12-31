import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { coros } from './coros'
import { CONNECTOR_UNAUTHORIZED } from './types'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  vi.stubEnv('COROS_CLIENT_ID', 'cid')
  vi.stubEnv('COROS_CLIENT_SECRET', 'csecret')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('coros', () => {
  it('is configured only with both env vars', () => {
    expect(coros.isConfigured()).toBe(true)
    vi.stubEnv('COROS_CLIENT_ID', '')
    expect(coros.isConfigured()).toBe(false)
  })

  it('builds an authorize URL without PKCE', () => {
    const url = new URL(coros.buildAuthorizeUrl({ redirectUri: 'https://app/cb', state: 's1' }))
    expect(url.origin + url.pathname).toBe('https://open.coros.com/oauth2/authorize')
    expect(url.searchParams.get('client_id')).toBe('cid')
    expect(url.searchParams.get('state')).toBe('s1')
    expect(url.searchParams.get('code_challenge')).toBeNull()
    expect(coros.usesPkce).toBe(false)
  })

  it('reads tokens and openId from a flat or a wrapped token response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ result: '0000', data: { access_token: 'a', refresh_token: 'r', expires_in: 100, openId: 'o1' } })))
    expect(await coros.exchangeCode({ code: 'c', redirectUri: 'https://app/cb' })).toMatchObject({ accessToken: 'a', refreshToken: 'r', externalUserId: 'o1' })
    vi.stubGlobal('fetch', vi.fn(async () => json({ access_token: 'b', openId: 'o2' })))
    expect(await coros.exchangeCode({ code: 'c', redirectUri: 'https://app/cb' })).toMatchObject({ accessToken: 'b', externalUserId: 'o2' })
  })

  it('treats a COROS error result as unauthorized', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ result: '1001', message: 'token invalid' })))
    await expect(coros.refresh('r', { externalUserId: 'o' })).rejects.toThrow(CONNECTOR_UNAUTHORIZED)
  })

  it('lists workouts over 30 days, newest first, with the FIT url and the known sports', async () => {
    const fetchMock = vi.fn(async () =>
      json({
        result: '0000',
        data: [
          { labelId: 1, mode: 8, startTime: 1_700_000_000, distance: 10000, duration: 3000, fitUrl: 'https://f/1.fit' },
          { labelId: 2, mode: 99, startTime: 1_700_100_000, name: 'Yoga' },
        ],
      })
    )
    vi.stubGlobal('fetch', fetchMock)
    const list = await coros.listActivities({ accessToken: 'tok', externalUserId: 'o1' }, { limit: 5 })
    expect(list.map((a) => a.id)).toEqual(['2', '1'])
    expect(list[1]).toMatchObject({ sportType: 'run', distanceM: 10000, durationS: 3000, fileUrl: 'https://f/1.fit' })
    expect(list[0]).toMatchObject({ name: 'Yoga', sportType: 'other' })
    const q = new URL((fetchMock.mock.calls[0] as unknown[])[0] as string).searchParams
    expect(q.get('openId')).toBe('o1')
    expect(q.get('token')).toBe('tok')
    expect(q.get('startDate')).toMatch(/^\d{8}$/)
  })

  it('asks to reconnect when the openId is missing', async () => {
    await expect(coros.listActivities({ accessToken: 't', externalUserId: null }, { limit: 1 })).rejects.toThrow('reconnect')
  })

  it('downloads the signed file URL without an Authorization header', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([9])))
    vi.stubGlobal('fetch', fetchMock)
    const a = { id: '1', name: 'x', sportType: 'run', startedAt: '2026-01-01T00:00:00Z', distanceM: 0, durationS: 0, fileUrl: 'https://f/1.fit' }
    await coros.downloadFile({ accessToken: 't', externalUserId: 'o' }, a)
    expect(fetchMock.mock.calls[0]).toEqual(['https://f/1.fit'])
  })
})
