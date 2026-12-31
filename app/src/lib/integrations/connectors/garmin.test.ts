import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { garmin } from './garmin'
import { CONNECTOR_UNAUTHORIZED } from './types'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  vi.stubEnv('GARMIN_CLIENT_ID', 'gid')
  vi.stubEnv('GARMIN_CLIENT_SECRET', 'gsecret')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('garmin', () => {
  it('is configured only with both env vars', () => {
    expect(garmin.isConfigured()).toBe(true)
    vi.stubEnv('GARMIN_CLIENT_SECRET', '')
    expect(garmin.isConfigured()).toBe(false)
  })

  it('builds an authorize URL with state and an S256 PKCE challenge', () => {
    const url = new URL(garmin.buildAuthorizeUrl({ redirectUri: 'https://app/cb', state: 's1', codeChallenge: 'chal' }))
    expect(url.origin + url.pathname).toBe('https://connect.garmin.com/oauth2Confirm')
    expect(url.searchParams.get('client_id')).toBe('gid')
    expect(url.searchParams.get('state')).toBe('s1')
    expect(url.searchParams.get('redirect_uri')).toBe('https://app/cb')
    expect(url.searchParams.get('code_challenge')).toBe('chal')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  })

  it('exchanges a code with the PKCE verifier and reads the Garmin user id', async () => {
    const fetchMock = vi.fn(async (...args: [string, RequestInit?]) =>
      args[0].includes('/oauth/token') ? json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 }) : json({ userId: 'u-1' })
    )
    vi.stubGlobal('fetch', fetchMock)
    const tokens = await garmin.exchangeCode({ code: 'c', redirectUri: 'https://app/cb', codeVerifier: 'ver' })
    const form = new URLSearchParams(fetchMock.mock.calls[0][1]!.body as string)
    expect(form.get('grant_type')).toBe('authorization_code')
    expect(form.get('code_verifier')).toBe('ver')
    expect(form.get('client_secret')).toBe('gsecret')
    expect(tokens).toMatchObject({ accessToken: 'a', refreshToken: 'r', externalUserId: 'u-1' })
    expect(tokens.expiresAt).toBeGreaterThan(Date.now() / 1000)
  })

  it('maps a refused refresh token to the unauthorized sentinel', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'invalid_grant' }, 400)))
    await expect(garmin.refresh('old', { externalUserId: 'u' })).rejects.toThrow(CONNECTOR_UNAUTHORIZED)
  })

  it('keeps the old refresh token when Garmin sends no new one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ access_token: 'a2', expires_in: 60 })))
    const t = await garmin.refresh('old', { externalUserId: 'u' })
    expect(t).toMatchObject({ accessToken: 'a2', refreshToken: 'old', externalUserId: 'u' })
  })

  it('joins summaries with FIT links, asks windows of 24 h, drops duplicates, newest first', async () => {
    const t0 = Math.floor(Date.now() / 1000)
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url)
        const first = urls.length <= 2
        if (url.includes('/activityFiles')) {
          return json(first ? [{ summaryId: 's1', fileType: 'FIT', callbackURL: 'https://files/s1' }] : [])
        }
        return json(
          first
            ? [
                { summaryId: 's1', activityName: 'Morning run', activityType: 'RUNNING', startTimeInSeconds: t0 - 100, durationInSeconds: 1800, distanceInMeters: 5000 },
                { summaryId: 's2', activityType: 'CYCLING', startTimeInSeconds: t0 - 5000 },
              ]
            : []
        )
      })
    )
    const list = await garmin.listActivities({ accessToken: 'a', externalUserId: 'u' }, { limit: 10 })
    expect(list.map((a) => a.id)).toEqual(['s1', 's2'])
    expect(list[0]).toMatchObject({ name: 'Morning run', sportType: 'running', distanceM: 5000, durationS: 1800, fileUrl: 'https://files/s1' })
    expect(list[1].fileUrl).toBeUndefined()
    for (const u of urls) {
      const q = new URL(u).searchParams
      expect(Number(q.get('uploadEndTimeInSeconds')) - Number(q.get('uploadStartTimeInSeconds'))).toBeLessThan(86400)
    }
  })

  it('downloads the FIT file with the bearer token and refuses an activity without a file', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])))
    vi.stubGlobal('fetch', fetchMock)
    const session = { accessToken: 'tok', externalUserId: 'u' }
    const base = { id: 's1', name: 'x', sportType: 'run', startedAt: '2026-01-01T00:00:00Z', distanceM: 0, durationS: 0 }
    const buf = await garmin.downloadFile(session, { ...base, fileUrl: 'https://files/s1' })
    expect([...buf]).toEqual([1, 2, 3])
    expect((fetchMock.mock.calls[0] as unknown[])[1]).toMatchObject({ headers: { Authorization: 'Bearer tok' } })
    await expect(garmin.downloadFile(session, base)).rejects.toThrow('no FIT file')
  })
})
