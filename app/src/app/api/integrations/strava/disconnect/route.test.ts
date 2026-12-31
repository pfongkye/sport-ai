import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ACCESS = 'canary-access-token'
const REFRESH = 'canary-refresh-token'
const NOW = () => Math.floor(Date.now() / 1000)

interface Conn {
  access_token_enc: string
  refresh_token_enc: string
  expires_at: number
}
const state = {
  user: { id: 'user-1' } as { id: string } | null,
  conn: null as Conn | null,
  deleteError: false,
  adminThrows: false,
  deletes: 0,
}

const admin = {
  rpc: async (name: string, args: Record<string, string>) =>
    name === 'decrypt_api_key'
      ? { data: args.key_enc.replace(/^enc:/, ''), error: null }
      : { data: `enc:${args.key_text}`, error: null },
  from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.conn, error: null }) }) }),
    upsert: async (row: Conn) => {
      state.conn = row
      return { error: null }
    },
  }),
}
const userClient = {
  auth: { getUser: async () => ({ data: { user: state.user } }) },
  from: () => ({
    delete: () => ({
      eq: async () => {
        state.deletes++
        if (state.deleteError) return { error: { message: 'nope' } }
        state.conn = null
        return { error: null }
      },
    }),
  }),
}
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => userClient,
  createAdminClient: async () => {
    if (state.adminThrows) throw new Error('no key')
    return admin
  },
}))

import { POST } from './route'

const ok = () => new Response('{}', { status: 200 })
let fetchMock: ReturnType<typeof vi.fn>
let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.stubEnv('STRAVA_CLIENT_ID', '1')
  vi.stubEnv('STRAVA_CLIENT_SECRET', 'secret')
  state.user = { id: 'user-1' }
  state.conn = {
    access_token_enc: `enc:${ACCESS}`,
    refresh_token_enc: `enc:${REFRESH}`,
    expires_at: NOW() + 3600,
  }
  state.deleteError = false
  state.adminThrows = false
  state.deletes = 0
  fetchMock = vi.fn(async () => ok())
  vi.stubGlobal('fetch', fetchMock)
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const logged = () => JSON.stringify(warn.mock.calls)

describe('POST /api/integrations/strava/disconnect', () => {
  it('401 when signed out and calls nothing', async () => {
    state.user = null
    expect((await POST()).status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(state.deletes).toBe(0)
  })

  it('revokes at Strava, deletes the tokens and says so', async () => {
    const res = await POST()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      disconnected: true,
      stravaRevoked: true,
      stravaStatus: 'revoked',
    })
    expect(fetchMock.mock.calls[0][0]).toBe('https://www.strava.com/oauth/deauthorize')
    expect(state.conn).toBeNull()
  })

  it('refreshes an expired token, revokes it and deletes the tokens', async () => {
    state.conn!.expires_at = NOW() - 5
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith('/oauth/token')
        ? new Response(
            JSON.stringify({
              access_token: 'canary-new',
              refresh_token: 'canary-new-r',
              expires_at: NOW() + 3600,
              expires_in: 3600,
              token_type: 'Bearer',
            }),
            { status: 200 }
          )
        : ok()
    )
    const res = await POST()
    expect((await res.json()).stravaRevoked).toBe(true)
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      'https://www.strava.com/oauth/token',
      'https://www.strava.com/oauth/deauthorize',
    ])
    expect(state.conn).toBeNull()
  })

  it.each([401, 500])('Strava %i: tokens are still deleted, response says not revoked', async (s) => {
    fetchMock.mockImplementation(async () => new Response(ACCESS, { status: s }))
    const res = await POST()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      disconnected: true,
      stravaRevoked: false,
      stravaStatus: 'failed',
      stravaCode: `http_${s}`,
    })
    expect(state.conn).toBeNull()
    expect(logged()).toContain(`http_${s}`)
    expect(logged()).toContain('user-1')
  })

  it('network error: tokens are still deleted and logs carry the code only', async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError(`fetch failed ${ACCESS}`)
    })
    const res = await POST()
    expect((await res.json()).stravaCode).toBe('network')
    expect(state.conn).toBeNull()
    expect(logged()).not.toContain(ACCESS)
    expect(logged()).not.toContain(REFRESH)
  })

  it('not connected: no call to Strava, disconnected true, not revoked', async () => {
    state.conn = null
    const res = await POST()
    expect(await res.json()).toEqual({
      disconnected: true,
      stravaRevoked: false,
      stravaStatus: 'not_connected',
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(state.deletes).toBe(1)
  })

  it('still disconnects when the service-role client cannot be created', async () => {
    state.adminThrows = true
    const res = await POST()
    expect(res.status).toBe(200)
    expect((await res.json()).stravaStatus).toBe('failed')
    expect(state.conn).toBeNull()
  })

  it('500 when the local delete fails', async () => {
    state.deleteError = true
    expect((await POST()).status).toBe(500)
  })
})
