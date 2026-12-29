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
 * Pins the login allow-list semantics: fail-OPEN when nothing is configured, exact + case-insensitive
 * match on ALLOWED_EMAILS union the allowed_emails table, admins always in. These gate who can sign in.
 */
describe('allow-list', () => {
  beforeEach(() => {
    rows = []
    readError = null
    calls = 0
    __resetAllowList()
    vi.stubEnv('ALLOWED_EMAILS', '')
    vi.stubEnv('ADMIN_EMAILS', '')
  })
  afterEach(() => vi.unstubAllEnvs())

  it('is OFF (allows everyone) when the variable and the table are empty', async () => {
    expect(await allowListEnabled()).toBe(false)
    expect(await isEmailAllowed('anyone@example.com')).toBe(true)
    expect(await isEmailAllowed(null)).toBe(true)
  })

  it('matches the env variable exactly, case-insensitively, with whitespace separators', async () => {
    vi.stubEnv('ALLOWED_EMAILS', ' a@example.com \n B@Example.com ')
    expect(await allowListEnabled()).toBe(true)
    expect(await isEmailAllowed('A@EXAMPLE.COM')).toBe(true)
    expect(await isEmailAllowed('b@example.com')).toBe(true)
    expect(await isEmailAllowed('c@example.com')).toBe(false)
    expect(await isEmailAllowed('a@example.com.evil.io')).toBe(false)
    expect(await isEmailAllowed(null)).toBe(false)
  })

  it('uses the table, and the union with the env variable', async () => {
    rows = [{ email: 'db@example.com' }]
    vi.stubEnv('ALLOWED_EMAILS', 'env@example.com')
    expect(await isEmailAllowed('DB@example.com')).toBe(true)
    expect(await isEmailAllowed('env@example.com')).toBe(true)
    expect(await isEmailAllowed('other@example.com')).toBe(false)
  })

  it('a row in the table turns the allow-list on with no env variable', async () => {
    rows = [{ email: 'db@example.com' }]
    expect(await allowListEnabled()).toBe(true)
    expect(await isEmailAllowed('other@example.com')).toBe(false)
  })

  it('admins are always allowed', async () => {
    rows = [{ email: 'db@example.com' }]
    vi.stubEnv('ADMIN_EMAILS', 'Boss@example.com')
    expect(await isEmailAllowed('boss@example.com')).toBe(true)
  })

  it('uses only the env variable when the table is missing (migration 032 not applied)', async () => {
    readError = { code: '42P01' }
    expect(await isEmailAllowed('anyone@example.com')).toBe(true)
    __resetAllowList()
    vi.stubEnv('ALLOWED_EMAILS', 'env@example.com')
    expect(await isEmailAllowed('anyone@example.com')).toBe(false)
    expect(await isEmailAllowed('env@example.com')).toBe(true)
  })

  it('fails closed when the table cannot be read and was never read before', async () => {
    readError = { code: '08006' }
    vi.stubEnv('ALLOWED_EMAILS', 'env@example.com')
    expect(await isEmailAllowed('anyone@example.com')).toBe(false)
    expect(await isEmailAllowed('env@example.com')).toBe(true)
    __resetAllowList()
    readError = { code: '08006' }
    expect(await isEmailAllowed('anyone@example.com')).toBe(false)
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
