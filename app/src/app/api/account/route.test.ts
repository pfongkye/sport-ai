import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAdmin, newState, type FakeState } from '@/lib/account/__fixtures__'

const U = 'user-1'
const EMAIL = 'canary.athlete@example.com'
const FILE = 'canary-file-name.fit'

let s: FakeState
let user: { id: string; email?: string; last_sign_in_at?: string } | null
const signOut = vi.fn()
let signOutThrows = false
let adminThrows = false
let cookieNames: string[] = []
const deauthorize = vi.fn(async () => ({ status: 'revoked' as const }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user } }),
      signOut: async (o: unknown) => {
        if (signOutThrows) throw new Error('gotrue gone')
        return signOut(o)
      },
    },
  }),
  createAdminClient: async () => {
    if (adminThrows) throw new Error('no service key')
    return fakeAdmin(s)
  },
}))
const cookieSet = vi.fn()
vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => cookieNames.map((name) => ({ name, value: 'x' })),
    set: (...a: unknown[]) => cookieSet(...a),
  }),
}))
vi.mock('@/lib/integrations/strava/deauthorize', () => ({
  deauthorizeStrava: (...a: unknown[]) => deauthorize(...(a as [])),
}))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number, extra?: Record<string, unknown>) =>
      NextResponse.json({ error: key, ...extra }, { status }),
  }
})

import { DELETE } from './route'

let spies: ReturnType<typeof vi.spyOn>[]
const logged = () => JSON.stringify(spies.flatMap((x) => x.mock.calls))
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()
const req = (body: unknown, raw = false) =>
  new Request('http://x/api/account', {
    method: 'DELETE',
    body: raw ? (body as string) : JSON.stringify(body),
  })

beforeEach(() => {
  vi.stubEnv('ADMIN_EMAILS', 'boss@example.com')
  s = newState()
  s.users.add(U)
  s.db = {
    strava_connections: [{ user_id: U, athlete_id: '987654321' }],
    allowed_emails: [{ email: EMAIL }],
    profiles: [{ id: U }],
  }
  s.files = { activities: [`${U}/${FILE}`], nutrition: [], audio: [], 'recipe-images': [] }
  user = { id: U, email: EMAIL, last_sign_in_at: minutesAgo(1) }
  signOutThrows = false
  adminThrows = false
  cookieNames = ['sb-sportai-auth-token.0', 'sb-sportai-auth-token.1', 'sb-sportai-auth-code-verifier', 'sport-lang']
  signOut.mockClear()
  deauthorize.mockClear()
  cookieSet.mockClear()
  spies = [
    vi.spyOn(console, 'warn').mockImplementation(() => {}),
    vi.spyOn(console, 'error').mockImplementation(() => {}),
    vi.spyOn(console, 'info').mockImplementation(() => {}),
  ]
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('DELETE /api/account', () => {
  it('401 without a session and deletes nothing', async () => {
    user = null
    const res = await DELETE(req({ confirm: 'DELETE' }))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    expect(s.calls).toEqual([])
  })

  it('401 api.accountReauthRequired when the last sign-in is older than 10 minutes', async () => {
    user!.last_sign_in_at = minutesAgo(11)
    const res = await DELETE(req({ confirm: 'DELETE' }))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'api.accountReauthRequired', reason: 'reauth_required' })
    expect(s.calls).toEqual([])
    expect(s.users.has(U)).toBe(true)
  })

  it('accepts a sign-in 9 minutes old', async () => {
    user!.last_sign_in_at = minutesAgo(9)
    expect((await DELETE(req({ confirm: 'DELETE' }))).status).toBe(200)
  })

  it.each([undefined, 'not-a-date'])('401 reauth when last_sign_in_at is %s (fails closed)', async (v) => {
    user!.last_sign_in_at = v
    expect((await DELETE(req({ confirm: 'DELETE' }))).status).toBe(401)
    expect(s.calls).toEqual([])
  })

  it.each([{}, { confirm: 'delete me' }, { confirm: '' }, { confirm: 1 }, { confirm: null }, null, []])(
    '400 api.accountConfirmMismatch for %j',
    async (body) => {
      const res = await DELETE(req(body))
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('api.accountConfirmMismatch')
      expect(s.calls).toEqual([])
    }
  )

  it('400 for a body that is not JSON', async () => {
    const res = await DELETE(req('{nope', true))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('api.accountConfirmMismatch')
  })

  it.each(['DELETE', 'delete', 'Delete', 'SUPPRIMER', 'supprimer', ' Supprimer '])(
    '200 for the confirmation word %j',
    async (word) => {
      s.users.add(U)
      const res = await DELETE(req({ confirm: word }))
      expect(res.status).toBe(200)
    }
  )

  it('409 api.accountAdminCannotDelete for an email in ADMIN_EMAILS, whatever its case', async () => {
    user!.email = 'Boss@Example.com'
    const res = await DELETE(req({ confirm: 'DELETE' }))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('api.accountAdminCannotDelete')
    expect(s.calls).toEqual([])
    expect(deauthorize).not.toHaveBeenCalled()
  })

  it('200 deletes the athlete, signs out and expires only the auth cookies', async () => {
    const res = await DELETE(req({ confirm: 'DELETE' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body.deleted).toBe(true)
    expect(body.steps.map((x: { name: string }) => x.name)).toEqual([
      'strava',
      'webhook_events',
      'storage',
      'access_lists',
      'auth_user',
      'check',
    ])
    expect(s.users.has(U)).toBe(false)
    expect(s.files.activities).toEqual([])
    expect(s.db.allowed_emails).toEqual([])
    expect(deauthorize).toHaveBeenCalledTimes(1)
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(cookieSet.mock.calls.map((c) => c[0]).sort()).toEqual([
      'sb-sportai-auth-code-verifier',
      'sb-sportai-auth-token.0',
      'sb-sportai-auth-token.1',
    ])
    for (const c of cookieSet.mock.calls) expect(c.slice(1)).toEqual(['', { path: '/', maxAge: 0 }])
  })

  it('uses the id and email of the session, never the request', async () => {
    s.users.add('user-2')
    s.db.profiles.push({ id: 'user-2' })
    await DELETE(req({ confirm: 'DELETE', userId: 'user-2', email: 'x@y.z', user_id: 'user-2' }))
    expect(s.users.has('user-2')).toBe(true)
    expect(s.users.has(U)).toBe(false)
    expect(s.db.profiles).toEqual([{ id: 'user-2' }])
  })

  it('200 and cookies cleared even when signOut throws', async () => {
    signOutThrows = true
    const res = await DELETE(req({ confirm: 'DELETE' }))
    expect(res.status).toBe(200)
    expect(cookieSet).toHaveBeenCalledTimes(3)
  })

  it('200 when the auth user was already gone (a retry)', async () => {
    s.users.delete(U)
    const res = await DELETE(req({ confirm: 'DELETE' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.steps.find((x: { name: string }) => x.name === 'auth_user').status).toBe('already_gone')
  })

  it.each([
    ['db.delete:strava_webhook_events', 'webhook_events'],
    ['storage.remove:activities', 'storage'],
    ['db.delete:feature_access', 'access_lists'],
    ['auth.deleteUser', 'auth_user'],
  ])('500 api.accountDeleteFailed naming the step when %s fails; session and cookies are kept', async (op, step) => {
    s.db.strava_webhook_events = [{ id: 1, owner_id: '987654321' }]
    s.failOnce.add(op)
    const res = await DELETE(req({ confirm: 'DELETE' }))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'api.accountDeleteFailed', step })
    expect(cookieSet).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
    expect(s.users.has(U)).toBe(true)
    // the retry finishes
    expect((await DELETE(req({ confirm: 'DELETE' }))).status).toBe(200)
    expect(s.users.has(U)).toBe(false)
  })

  it('500 naming "setup" when the service-role client cannot be created', async () => {
    adminThrows = true
    const res = await DELETE(req({ confirm: 'DELETE' }))
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'api.accountDeleteFailed', step: 'setup' })
  })

  it('logs never contain the email, file names, the Strava id or a database message', async () => {
    s.failOnce.add('db.delete:feature_access')
    await DELETE(req({ confirm: 'DELETE' }))
    await DELETE(req({ confirm: 'DELETE' }))
    adminThrows = true
    await DELETE(req({ confirm: 'DELETE' }))
    const out = logged()
    expect(out).toContain(U)
    for (const secret of [EMAIL, 'canary', FILE, '987654321', 'secret detail', 'no service key', 'example.com'])
      expect(out).not.toContain(secret)
  })
})
