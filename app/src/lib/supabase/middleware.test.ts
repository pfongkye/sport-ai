import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

let user: { email: string; banned_until?: string } | null = null
const signOut = vi.fn(async () => ({}))
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user } }), signOut } }),
}))
vi.mock('@/lib/auth/allow-list', () => ({ isEmailAllowed: async () => true }))

import { updateSession } from './middleware'

const req = (path: string) => new NextRequest(`http://localhost:3000${path}`)
const FUTURE = new Date(Date.now() + 3600_000).toISOString()
const PAST = new Date(Date.now() - 3600_000).toISOString()

beforeEach(() => {
  user = null
  signOut.mockClear()
})

describe('disabled accounts', () => {
  it('answers 403 JSON on an API route and keeps the session untouched', async () => {
    user = { email: 'a@x.com', banned_until: FUTURE }
    const res = await updateSession(req('/api/ai/chat'))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'Account disabled' })
  })

  it('signs out and redirects a page request to /login?error=account_disabled', async () => {
    user = { email: 'a@x.com', banned_until: FUTURE }
    const res = await updateSession(req('/dashboard'))
    expect(signOut).toHaveBeenCalled()
    expect(res.status).toBe(307)
    const location = new URL(res.headers.get('location')!)
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('error')).toBe('account_disabled')
  })

  it('does not loop on the login page', async () => {
    user = { email: 'a@x.com', banned_until: FUTURE }
    const res = await updateSession(req('/login?error=account_disabled'))
    expect(res.status).toBe(200)
  })

  it('lets an account through when the ban is over or absent', async () => {
    user = { email: 'a@x.com', banned_until: PAST }
    expect((await updateSession(req('/api/ai/chat'))).status).toBe(200)
    user = { email: 'a@x.com' }
    expect((await updateSession(req('/dashboard'))).status).toBe(200)
    expect(signOut).not.toHaveBeenCalled()
  })
})

describe('/account-deleted', () => {
  it('shows a signed-out visitor the page instead of redirecting to /login', async () => {
    user = null
    const res = await updateSession(req('/account-deleted'))
    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
  })

  it('still redirects a signed-out visitor from a private page', async () => {
    user = null
    const res = await updateSession(req('/dashboard'))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')!).pathname).toBe('/login')
  })
})
