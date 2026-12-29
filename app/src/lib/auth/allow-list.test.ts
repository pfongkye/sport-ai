import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

let rows: { email: string }[] = []
let readError: { code: string } | null = null
let calls = 0
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => ({
    from: () => ({
      select: async () => {
        calls++
        return readError ? { data: null, error: readError } : { data: rows, error: null }
      },
    }),
  }),
}))

import { isEmailAllowed, allowListEnabled, invalidateAllowList, __resetAllowList } from './allow-list'

/**
 * Pins the login allow-list semantics: OFF when the table is empty, exact + case-insensitive match when it
 * has emails, admins always in. There is no environment variable. These rules gate who can sign in.
 */
describe('allow-list', () => {
  beforeEach(() => {
    rows = []
    readError = null
    calls = 0
    __resetAllowList()
    vi.stubEnv('ADMIN_EMAILS', '')
    // The old variable is not read any more: setting it must change nothing.
    vi.stubEnv('ALLOWED_EMAILS', 'ignored@example.com')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('is OFF (allows everyone) when no email is saved, whatever ALLOWED_EMAILS says', async () => {
    expect(await allowListEnabled()).toBe(false)
    expect(await isEmailAllowed('anyone@example.com')).toBe(true)
    expect(await isEmailAllowed(null)).toBe(true)
  })

  it('is ON with one saved email: exact, case-insensitive, nobody else', async () => {
    rows = [{ email: 'db@example.com' }]
    expect(await allowListEnabled()).toBe(true)
    expect(await isEmailAllowed(' DB@Example.com ')).toBe(true)
    expect(await isEmailAllowed('other@example.com')).toBe(false)
    expect(await isEmailAllowed('db@example.com.evil.io')).toBe(false)
    expect(await isEmailAllowed(null)).toBe(false)
  })

  it('admins are always allowed', async () => {
    rows = [{ email: 'db@example.com' }]
    vi.stubEnv('ADMIN_EMAILS', 'Boss@example.com')
    expect(await isEmailAllowed('boss@example.com')).toBe(true)
  })

  it('is OFF when the table is missing (migration 032 not applied)', async () => {
    readError = { code: '42P01' }
    expect(await isEmailAllowed('anyone@example.com')).toBe(true)
    __resetAllowList()
    readError = { code: 'PGRST205' }
    expect(await allowListEnabled()).toBe(false)
  })

  it('fails closed (admins only) when the table cannot be read and was never read before', async () => {
    readError = { code: '08006' }
    vi.stubEnv('ADMIN_EMAILS', 'boss@example.com')
    expect(await isEmailAllowed('anyone@example.com')).toBe(false)
    expect(await isEmailAllowed('boss@example.com')).toBe(true)
  })

  it('keeps the last snapshot when a later read fails', async () => {
    rows = [{ email: 'db@example.com' }]
    expect(await isEmailAllowed('db@example.com')).toBe(true)
    readError = { code: '08006' }
    invalidateAllowList()
    expect(await isEmailAllowed('db@example.com')).toBe(true)
    expect(await isEmailAllowed('other@example.com')).toBe(false)
  })

  it('reads the table at most once per 30 seconds until invalidated', async () => {
    await isEmailAllowed('a@example.com')
    await isEmailAllowed('b@example.com')
    expect(calls).toBe(1)
    invalidateAllowList()
    await isEmailAllowed('a@example.com')
    expect(calls).toBe(2)
  })
})
