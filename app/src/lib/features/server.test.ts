import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.unmock('@/lib/features/server')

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

import { enabledFeatures, isFeatureEnabled } from './server'

beforeEach(() => {
  grants = []
  failRead = false
})

describe('module access from feature_access', () => {
  it('is off for everyone when nothing is granted (fail closed)', async () => {
    expect(await isFeatureEnabled('routes', 'a@x.com')).toBe(false)
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: false, nutrition: false })
  })

  it('enables only the granted module, email matched case-insensitively', async () => {
    grants = [{ email: 'g@x.com', feature: 'nutrition' }]
    expect(await enabledFeatures('G@x.com')).toEqual({ routes: false, nutrition: true })
    expect(await isFeatureEnabled('routes', ' g@x.com ')).toBe(false)
    expect(await isFeatureEnabled('nutrition', 'other@x.com')).toBe(false)
    expect(await isFeatureEnabled('nutrition', 'g@x.com.evil.io')).toBe(false)
  })

  it('keeps the two modules independent', async () => {
    grants = [
      { email: 'a@x.com', feature: 'routes' },
      { email: 'b@x.com', feature: 'nutrition' },
    ]
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: true, nutrition: false })
    expect(await enabledFeatures('b@x.com')).toEqual({ routes: false, nutrition: true })
  })

  it('denies a missing email', async () => {
    expect(await isFeatureEnabled('routes', null)).toBe(false)
    expect(await enabledFeatures(undefined)).toEqual({ routes: false, nutrition: false })
  })

  it('ignores a grant for an unknown module', async () => {
    grants = [{ email: 'a@x.com', feature: 'telepathy' }]
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: false, nutrition: false })
  })

  it('turns every module off when the table cannot be read (migration 031 missing)', async () => {
    failRead = true
    expect(await enabledFeatures('a@x.com')).toEqual({ routes: false, nutrition: false })
  })
})
