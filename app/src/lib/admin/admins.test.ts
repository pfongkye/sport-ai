import { describe, it, expect, vi, afterEach } from 'vitest'
import { isAdmin } from './admins'

afterEach(() => vi.unstubAllEnvs())

describe('isAdmin', () => {
  it('nobody is an admin when ADMIN_EMAILS is unset or blank (fail closed)', () => {
    vi.stubEnv('ADMIN_EMAILS', '')
    expect(isAdmin('a@x.com')).toBe(false)
    vi.stubEnv('ADMIN_EMAILS', '  ,, ')
    expect(isAdmin('a@x.com')).toBe(false)
  })
  it('matches exact emails, case-insensitive, comma or whitespace separated', () => {
    vi.stubEnv('ADMIN_EMAILS', 'A@x.com, b@x.com\nc@x.com')
    expect(isAdmin('a@X.com')).toBe(true)
    expect(isAdmin(' c@x.com ')).toBe(true)
    expect(isAdmin('d@x.com')).toBe(false)
    expect(isAdmin('a@x.com.evil.io')).toBe(false)
    expect(isAdmin('evil-a@x.com')).toBe(false)
  })
  it('denies a missing email', () => {
    vi.stubEnv('ADMIN_EMAILS', 'a@x.com')
    expect(isAdmin(null)).toBe(false)
    expect(isAdmin(undefined)).toBe(false)
    expect(isAdmin('')).toBe(false)
  })
})
