import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'

let grants: { email: string; feature: string }[] = []
let failRead = false
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => ({
    from: () => ({
      select: () => ({
        eq: async (_col: string, email: string) =>
          failRead
            ? { data: null, error: { code: '42P01' } }
            : { data: grants.filter((g) => g.email === email), error: null },
      }),
    }),
  }),
}))

import { enabledFeatures, isFeatureEnabled, isFeatureInEnv } from './server'

beforeEach(() => {
  grants = []
  failRead = false
})
afterEach(() => vi.unstubAllEnvs())

describe('feature email lists', () => {
  it('is off for everyone when the variable is unset or empty and nothing is granted (fail closed)', async () => {
    vi.stubEnv('FEATURE_ROUTES_EMAILS', '')
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', '  ')
    expect(await isFeatureEnabled('routes', 'a@x.com')).toBe(false)
    expect(await isFeatureEnabled('nutrition', 'a@x.com')).toBe(false)
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: false, nutrition: false })
  })

  it('matches exact emails, case-insensitive, comma or whitespace separated', async () => {
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', 'A@x.com, b@x.com\nc@x.com')
    expect(await isFeatureEnabled('nutrition', 'a@X.com')).toBe(true)
    expect(await isFeatureEnabled('nutrition', ' c@x.com ')).toBe(true)
    expect(await isFeatureEnabled('nutrition', 'd@x.com')).toBe(false)
    expect(await isFeatureEnabled('nutrition', 'a@x.com.evil.io')).toBe(false)
    expect(isFeatureInEnv('nutrition', 'B@x.com')).toBe(true)
  })

  it('denies a missing email even with a list', async () => {
    vi.stubEnv('FEATURE_ROUTES_EMAILS', 'a@x.com')
    expect(await isFeatureEnabled('routes', null)).toBe(false)
    expect(await isFeatureEnabled('routes', undefined)).toBe(false)
    expect(await enabledFeatures(null)).toEqual({ routes: false, nutrition: false })
  })

  it('keeps the two lists independent', async () => {
    vi.stubEnv('FEATURE_ROUTES_EMAILS', 'a@x.com')
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', 'b@x.com')
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: true, nutrition: false })
    expect(await enabledFeatures('b@x.com')).toEqual({ routes: false, nutrition: true })
  })
})

describe('grants from the admin portal', () => {
  it('enables a module for a granted email, case-insensitive, without touching the env', async () => {
    grants = [{ email: 'g@x.com', feature: 'nutrition' }]
    expect(await enabledFeatures('G@x.com')).toEqual({ routes: false, nutrition: true })
    expect(await isFeatureEnabled('routes', 'g@x.com')).toBe(false)
    expect(await isFeatureEnabled('nutrition', 'other@x.com')).toBe(false)
  })

  it('adds to the env list instead of replacing it', async () => {
    vi.stubEnv('FEATURE_ROUTES_EMAILS', 'a@x.com')
    grants = [{ email: 'a@x.com', feature: 'nutrition' }]
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: true, nutrition: true })
  })

  it('ignores a grant for an unknown module', async () => {
    grants = [{ email: 'a@x.com', feature: 'telepathy' }]
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: false, nutrition: false })
  })

  it('falls back to the env lists when the grants cannot be read (migration 031 missing)', async () => {
    failRead = true
    vi.stubEnv('FEATURE_ROUTES_EMAILS', 'a@x.com')
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: true, nutrition: false })
    expect(await enabledFeatures('b@x.com')).toEqual({ routes: false, nutrition: false })
  })
})
