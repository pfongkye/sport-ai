import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deauthorizeStrava } from './deauthorize'

const ACCESS = 'canary-access-token'
const REFRESH = 'canary-refresh-token'
const NEW_ACCESS = 'canary-new-access-token'
const NOW = () => Math.floor(Date.now() / 1000)

interface Conn {
  access_token_enc: string
  refresh_token_enc: string
  expires_at: number
}

/** In-memory admin client: strava_connections select/upsert and the encrypt/decrypt RPCs. */
function makeAdmin(conn: Conn | null, opts: { readError?: boolean; decryptError?: boolean } = {}) {
  const state = { conn }
  const admin = {
    rpc: async (name: string, args: Record<string, string>) => {
      if (name === 'decrypt_api_key') {
        if (opts.decryptError) return { data: null, error: { message: 'secret detail' } }
        return { data: args.key_enc.replace(/^enc:/, ''), error: null }
      }
      return { data: `enc:${args.key_text}`, error: null }
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () =>
            opts.readError
              ? { data: null, error: { message: 'boom' } }
              : { data: state.conn, error: null },
        }),
      }),
      upsert: async (row: Record<string, unknown>) => {
        state.conn = {
          access_token_enc: row.access_token_enc as string,
          refresh_token_enc: row.refresh_token_enc as string,
          expires_at: row.expires_at as number,
        }
        return { error: null }
      },
    }),
  }
  return { admin: admin as never, state }
}

const valid = (): Conn => ({
  access_token_enc: `enc:${ACCESS}`,
  refresh_token_enc: `enc:${REFRESH}`,
  expires_at: NOW() + 3600,
})
const expired = (): Conn => ({ ...valid(), expires_at: NOW() - 10 })

const res = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status })

beforeEach(() => {
  vi.stubEnv('STRAVA_CLIENT_ID', '1')
  vi.stubEnv('STRAVA_CLIENT_SECRET', 'secret')
})

describe('deauthorizeStrava', () => {
  it('posts the decrypted access token to /oauth/deauthorize and reports revoked', async () => {
    const { admin } = makeAdmin(valid())
    const fetchMock = vi.fn(async () => res(200, { access_token: ACCESS }))
    const out = await deauthorizeStrava(admin, 'u1', { fetch: fetchMock as never })
    expect(out).toEqual({ status: 'revoked' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://www.strava.com/oauth/deauthorize')
    expect(init.method).toBe('POST')
    expect(new URLSearchParams(init.body as string).get('access_token')).toBe(ACCESS)
  })

  it('refreshes an expired token first, stores the new tokens, then revokes the new one', async () => {
    const { admin, state } = makeAdmin(expired())
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/oauth/token')
        ? res(200, {
            token_type: 'Bearer',
            access_token: NEW_ACCESS,
            refresh_token: 'canary-new-refresh',
            expires_at: NOW() + 21600,
            expires_in: 21600,
          })
        : res(200)
    )
    const out = await deauthorizeStrava(admin, 'u1', { fetch: fetchMock as never })
    expect(out).toEqual({ status: 'revoked' })
    const urls = fetchMock.mock.calls.map((c) => (c as unknown as [string])[0])
    expect(urls).toEqual([
      'https://www.strava.com/oauth/token',
      'https://www.strava.com/oauth/deauthorize',
    ])
    const refreshBody = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    )
    expect(refreshBody).toMatchObject({ grant_type: 'refresh_token', refresh_token: REFRESH })
    const revokeBody = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body
    expect(new URLSearchParams(revokeBody as string).get('access_token')).toBe(NEW_ACCESS)
    expect(state.conn?.access_token_enc).toBe(`enc:${NEW_ACCESS}`)
  })

  it('reports not_connected without calling Strava when there is no connection', async () => {
    const { admin } = makeAdmin(null)
    const fetchMock = vi.fn()
    const out = await deauthorizeStrava(admin, 'u1', { fetch: fetchMock as never })
    expect(out).toEqual({ status: 'not_connected' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([401, 500])('reports failed http_%i when Strava answers %i', async (status) => {
    const { admin } = makeAdmin(valid())
    const out = await deauthorizeStrava(admin, 'u1', {
      fetch: (async () => res(status, { message: ACCESS })) as never,
    })
    expect(out).toEqual({ status: 'failed', code: `http_${status}` })
  })

  it('reports failed network when the call throws, without the error text', async () => {
    const { admin } = makeAdmin(valid())
    const out = await deauthorizeStrava(admin, 'u1', {
      fetch: (async () => {
        throw new TypeError(`fetch failed ${ACCESS}`)
      }) as never,
    })
    expect(out).toEqual({ status: 'failed', code: 'network' })
    expect(JSON.stringify(out)).not.toContain(ACCESS)
  })

  it('reports refresh_failed when the expired token cannot be refreshed, and does not revoke', async () => {
    const { admin } = makeAdmin(expired())
    const fetchMock = vi.fn(async () => res(400, { message: 'Bad Request' }))
    const out = await deauthorizeStrava(admin, 'u1', { fetch: fetchMock as never })
    expect(out).toEqual({ status: 'failed', code: 'refresh_failed' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports refresh_failed when the refresh call has no network', async () => {
    const { admin } = makeAdmin(expired())
    const out = await deauthorizeStrava(admin, 'u1', {
      fetch: (async () => {
        throw new TypeError('fetch failed')
      }) as never,
    })
    expect(out).toEqual({ status: 'failed', code: 'refresh_failed' })
  })

  it('reports read_failed and decrypt_failed without the database message', async () => {
    const a = await deauthorizeStrava(makeAdmin(valid(), { readError: true }).admin, 'u1', {
      fetch: vi.fn() as never,
    })
    expect(a).toEqual({ status: 'failed', code: 'read_failed' })
    const b = await deauthorizeStrava(makeAdmin(valid(), { decryptError: true }).admin, 'u1', {
      fetch: vi.fn() as never,
    })
    expect(b).toEqual({ status: 'failed', code: 'decrypt_failed' })
    expect(JSON.stringify([a, b])).not.toContain('secret')
  })
})
