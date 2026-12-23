import { describe, it, expect, vi, afterEach } from 'vitest'
import { enabledFeatures, isFeatureEnabled } from './server'

afterEach(() => vi.unstubAllEnvs())

describe('feature email lists', () => {
  it('is off for everyone when the variable is unset or empty (fail closed)', () => {
    vi.stubEnv('FEATURE_ROUTES_EMAILS', '')
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', '  ')
    expect(isFeatureEnabled('routes', 'a@x.com')).toBe(false)
    expect(isFeatureEnabled('nutrition', 'a@x.com')).toBe(false)
    expect(enabledFeatures('a@x.com')).toEqual({ routes: false, nutrition: false })
  })

  it('matches exact emails, case-insensitive, comma or whitespace separated', () => {
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', 'A@x.com, b@x.com\nc@x.com')
    expect(isFeatureEnabled('nutrition', 'a@X.com')).toBe(true)
    expect(isFeatureEnabled('nutrition', ' c@x.com ')).toBe(true)
    expect(isFeatureEnabled('nutrition', 'd@x.com')).toBe(false)
    expect(isFeatureEnabled('nutrition', 'a@x.com.evil.io')).toBe(false)
  })

  it('denies a missing email even with a list', () => {
    vi.stubEnv('FEATURE_ROUTES_EMAILS', 'a@x.com')
    expect(isFeatureEnabled('routes', null)).toBe(false)
    expect(isFeatureEnabled('routes', undefined)).toBe(false)
  })

  it('keeps the two lists independent', () => {
    vi.stubEnv('FEATURE_ROUTES_EMAILS', 'a@x.com')
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', 'b@x.com')
    expect(enabledFeatures('a@x.com')).toEqual({ routes: true, nutrition: false })
    expect(enabledFeatures('b@x.com')).toEqual({ routes: false, nutrition: true })
  })
})
