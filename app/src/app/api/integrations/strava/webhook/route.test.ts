import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

// Only Supabase and the Strava import are mocked; route and webhook logic are real.
const importMock = vi.fn()
vi.mock('@/lib/integrations/strava/sync', () => ({
  importStravaActivities: (...a: unknown[]) => importMock(...a),
}))

const tokenMock = vi.fn()
vi.mock('@/lib/integrations/strava/tokens', async (orig) => ({
  ...(await orig<typeof import('@/lib/integrations/strava/tokens')>()),
  getValidAccessToken: (...a: unknown[]) => tokenMock(...a),
}))
const athleteMock = vi.fn()
vi.mock('@/lib/integrations/strava/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/integrations/strava/client')>()),
  getAuthenticatedAthlete: (...a: unknown[]) => athleteMock(...a),
}))

interface Row {
  id: number
  owner_id: number
  object_type: string
  object_id: number
  aspect_type: string
  event_time: number
  subscription_id: number
  updates: Record<string, unknown>
  received_at: string
  processed_at: string | null
  attempts: number
  last_error: string | null
  claim_until: number
}

const state = {
  events: [] as Row[],
  connections: [{ user_id: 'user-1', athlete_id: '555' }] as Array<{
    user_id: string
    athlete_id: string | null
  }>,
}

/** Minimal in-memory stand-in for the Supabase query builder used by the code under test. */
function makeAdmin() {
  const builder = (table: string) => {
    let op: 'select' | 'update' | 'delete' | 'upsert' = 'select'
    let patch: Record<string, unknown> = {}
    const filters: Array<(r: Record<string, unknown>) => boolean> = []
    let max = Infinity
    const rows = () =>
      (table === 'strava_webhook_events' ? state.events : state.connections) as Array<
        Record<string, unknown>
      >
    const run = () => {
      const list = rows()
      const match = list.filter((r) => filters.every((f) => f(r)))
      if (op === 'update') match.forEach((r) => Object.assign(r, patch))
      if (op === 'delete') {
        for (const r of match) list.splice(list.indexOf(r), 1)
      }
      return match.slice(0, max)
    }
    const b: Record<string, unknown> = {
      select: () => b,
      update: (p: Record<string, unknown>) => ((op = 'update'), (patch = p), b),
      delete: () => ((op = 'delete'), b),
      upsert: (row: Record<string, unknown>) => {
        const key = ['owner_id', 'object_type', 'object_id', 'aspect_type', 'event_time']
        if (!state.events.some((e) => key.every((k) => (e as never)[k] === row[k]))) {
          state.events.push({
            id: state.events.length + 1,
            received_at: new Date().toISOString(),
            processed_at: null,
            attempts: 0,
            last_error: null,
            claim_until: 0,
            ...row,
          } as Row)
        }
        return Promise.resolve({ error: null })
      },
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      is: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
      lt: (c: string, v: number) => (filters.push((r) => (r[c] as number) < v), b),
      order: () => b,
      limit: (n: number) => ((max = n), b),
      single: () => {
        const r = run()
        return Promise.resolve({ data: r[0] ?? null, error: r[0] ? null : { message: 'none' } })
      },
      maybeSingle: () => Promise.resolve({ data: run()[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown) =>
        Promise.resolve({ data: run(), error: null }).then(res),
    }
    return b
  }
  return { from: builder }
}

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => makeAdmin(),
}))

import { GET, POST } from './route'

const URL_BASE = 'http://localhost/api/integrations/strava/webhook'
const getReq = (qs: string) => new Request(`${URL_BASE}?${qs}`)
const postReq = (body: unknown) =>
  new Request(URL_BASE, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const deauth = () =>
  event({
    object_type: 'athlete',
    object_id: 555,
    aspect_type: 'update',
    updates: { authorized: 'false' },
  })
const event = (over: Record<string, unknown> = {}) => ({
  object_type: 'activity',
  object_id: 9001,
  aspect_type: 'create',
  owner_id: 555,
  subscription_id: 77,
  event_time: 1700000000,
  updates: {},
  ...over,
})

beforeEach(() => {
  state.events = []
  state.connections = [{ user_id: 'user-1', athlete_id: '555' }]
  importMock.mockReset()
  tokenMock.mockReset()
  athleteMock.mockReset()
  tokenMock.mockResolvedValue('tok')
  athleteMock.mockRejectedValue(new Error('STRAVA_UNAUTHORIZED'))
  importMock.mockResolvedValue({
    imported: 1,
    skipped: 0,
    failed: 0,
    rateLimited: false,
    details: [{ stravaId: 9001, name: 'Run', status: 'created' }],
  })
  process.env.STRAVA_WEBHOOK_VERIFY_TOKEN = 'secret-token'
  delete process.env.STRAVA_WEBHOOK_SUBSCRIPTION_ID
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('GET /api/integrations/strava/webhook', () => {
  it('echoes the challenge when mode and token match', async () => {
    const res = await GET(
      getReq('hub.mode=subscribe&hub.verify_token=secret-token&hub.challenge=abc123')
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ 'hub.challenge': 'abc123' })
  })

  it('returns 403 for a wrong token', async () => {
    const res = await GET(getReq('hub.mode=subscribe&hub.verify_token=nope&hub.challenge=abc'))
    expect(res.status).toBe(403)
  })

  it('returns 403 for a wrong mode', async () => {
    const res = await GET(getReq('hub.mode=other&hub.verify_token=secret-token&hub.challenge=abc'))
    expect(res.status).toBe(403)
  })

  it('returns 403 when the env token is not configured', async () => {
    delete process.env.STRAVA_WEBHOOK_VERIFY_TOKEN
    const res = await GET(getReq('hub.mode=subscribe&hub.verify_token=&hub.challenge=abc'))
    expect(res.status).toBe(403)
  })
})

describe('POST /api/integrations/strava/webhook', () => {
  it('imports a created activity for the matching athlete and marks it processed', async () => {
    const res = await POST(postReq(event()))
    expect(res.status).toBe(200)
    expect(importMock).toHaveBeenCalledTimes(1)
    const [, userId, opts] = importMock.mock.calls[0]
    expect(userId).toBe('user-1')
    expect(opts).toMatchObject({ activityIds: [9001] })
    expect(state.events).toHaveLength(1)
    expect(state.events[0].processed_at).not.toBeNull()
  })

  it('imports on update events too', async () => {
    const res = await POST(postReq(event({ aspect_type: 'update', updates: { title: 'x' } })))
    expect(res.status).toBe(200)
    expect(importMock).toHaveBeenCalledTimes(1)
  })

  it('does not import twice when Strava retries the same event', async () => {
    await POST(postReq(event()))
    await POST(postReq(event()))
    expect(state.events).toHaveLength(1)
    expect(importMock).toHaveBeenCalledTimes(1)
  })

  it('ignores an unknown athlete but still returns 200', async () => {
    const res = await POST(postReq(event({ owner_id: 999 })))
    expect(res.status).toBe(200)
    expect(importMock).not.toHaveBeenCalled()
    expect(state.events).toHaveLength(0)
  })

  it('ignores other object types and deleted activities', async () => {
    expect((await POST(postReq(event({ object_type: 'gear' })))).status).toBe(200)
    expect((await POST(postReq(event({ aspect_type: 'delete', event_time: 1 })))).status).toBe(200)
    expect(importMock).not.toHaveBeenCalled()
  })

  it('removes the connection on deauthorization', async () => {
    const res = await POST(
      postReq(
        event({
          object_type: 'athlete',
          object_id: 555,
          aspect_type: 'update',
          updates: { authorized: 'false' },
        })
      )
    )
    expect(res.status).toBe(200)
    expect(state.connections).toHaveLength(0)
    expect(importMock).not.toHaveBeenCalled()
  })

  it('keeps the connection when Strava says the token still works (forged deauth)', async () => {
    athleteMock.mockResolvedValue({ id: 555 })
    const res = await POST(postReq(deauth()))
    expect(res.status).toBe(200)
    expect(state.connections).toHaveLength(1)
  })

  it('keeps the connection and retries when verification hits a transient error', async () => {
    athleteMock.mockRejectedValue(new Error('Strava getAuthenticatedAthlete failed (503): x'))
    await POST(postReq(deauth()))
    expect(state.connections).toHaveLength(1)
    expect(state.events[0].processed_at).toBeNull()
    expect(state.events[0].attempts).toBe(1)
  })

  it('removes the connection when the refresh token is refused', async () => {
    tokenMock.mockRejectedValue(new Error('Strava token refresh failed (400): bad'))
    await POST(postReq(deauth()))
    expect(state.connections).toHaveLength(0)
  })

  it('keeps the connection on other athlete updates', async () => {
    await POST(
      postReq(event({ object_type: 'athlete', object_id: 555, aspect_type: 'update', updates: {} }))
    )
    expect(state.connections).toHaveLength(1)
  })

  it('returns 400 for a malformed body', async () => {
    expect((await POST(postReq('not json'))).status).toBe(400)
    expect((await POST(postReq({ object_type: 'activity' }))).status).toBe(400)
    expect((await POST(postReq(event({ object_id: 'abc' })))).status).toBe(400)
    expect((await POST(postReq([]))).status).toBe(400)
    expect(state.events).toHaveLength(0)
  })

  it('returns 403 for a wrong subscription_id and stores nothing', async () => {
    process.env.STRAVA_WEBHOOK_SUBSCRIPTION_ID = '123'
    const res = await POST(postReq(event({ subscription_id: 77 })))
    expect(res.status).toBe(403)
    expect(state.events).toHaveLength(0)
    expect(importMock).not.toHaveBeenCalled()
  })

  it('accepts the configured subscription_id', async () => {
    process.env.STRAVA_WEBHOOK_SUBSCRIPTION_ID = '77'
    expect((await POST(postReq(event()))).status).toBe(200)
    expect(importMock).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed import pending and retries it on the next call', async () => {
    importMock.mockRejectedValueOnce(new Error('boom'))
    const res = await POST(postReq(event()))
    expect(res.status).toBe(200)
    expect(state.events[0].processed_at).toBeNull()
    expect(state.events[0].last_error).toBe('boom')

    const res2 = await POST(postReq(event({ object_id: 9002, event_time: 1700000100 })))
    expect(res2.status).toBe(200)
    expect(state.events.every((e) => e.processed_at)).toBe(true)
    expect(importMock).toHaveBeenCalledTimes(3)
  })

  it('stops retrying after MAX_ATTEMPTS real failures', async () => {
    importMock.mockRejectedValue(new Error('boom'))
    for (let i = 0; i < 7; i++) await POST(postReq(event({ object_id: 1, event_time: 1 })))
    expect(importMock).toHaveBeenCalledTimes(5)
    expect(state.events[0].attempts).toBe(5)
  })

  it('does not process a row that another call has claimed', async () => {
    state.events.push({
      id: 50,
      owner_id: 555,
      object_type: 'activity',
      object_id: 9001,
      aspect_type: 'create',
      event_time: 1700000000,
      subscription_id: 77,
      updates: {},
      received_at: '',
      processed_at: null,
      attempts: 0,
      last_error: null,
      claim_until: Date.now() + 20000,
    })
    await POST(postReq(event()))
    expect(importMock).not.toHaveBeenCalled()
  })

  it('purges old processed rows', async () => {
    state.events.push({
      id: 60,
      owner_id: 555,
      object_type: 'activity',
      object_id: 1,
      aspect_type: 'create',
      event_time: 1,
      subscription_id: 77,
      updates: {},
      received_at: '',
      processed_at: new Date(Date.now() - 8 * 86400000).toISOString(),
      attempts: 0,
      last_error: null,
      claim_until: 0,
    })
    await POST(postReq(event()))
    expect(state.events.some((e) => e.id === 60)).toBe(false)
  })

  it('returns 413 for an oversize body, by header or by size', async () => {
    const big = JSON.stringify(event({ updates: { x: 'a'.repeat(20000) } }))
    expect((await POST(postReq(big))).status).toBe(413)
    const req = new Request(URL_BASE, {
      method: 'POST',
      headers: { 'content-length': '99999' },
      body: '{}',
    })
    expect((await POST(req)).status).toBe(413)
  })

  it('answers within the budget when the import hangs, leaving the event pending', async () => {
    vi.useFakeTimers()
    try {
      importMock.mockReturnValue(new Promise(() => {}))
      const p = POST(postReq(event()))
      await vi.advanceTimersByTimeAsync(1600)
      const res = await p
      expect(res.status).toBe(200)
      expect(state.events[0].processed_at).toBeNull()
      expect(state.events[0].attempts).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
