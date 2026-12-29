import { describe, it, expect } from 'vitest'
import { parseFeatureInput, parseGlobalKeyInput, parseLimitInput, parseAthleteActionInput } from './validation'

describe('parseFeatureInput', () => {
  it('accepts a valid body and lowercases the email', () => {
    expect(parseFeatureInput({ email: ' A@X.com ', feature: 'nutrition', enabled: true })).toEqual({
      ok: true, email: 'a@x.com', feature: 'nutrition', enabled: true,
    })
  })
  it.each([
    [{ email: 'nope', feature: 'nutrition', enabled: true }],
    [{ email: 'a@x.com', feature: 'billing', enabled: true }],
    [{ email: 'a@x.com', feature: 'routes', enabled: 'yes' }],
    [{ email: 'a@x.com, b@x.com', feature: 'routes', enabled: true }],
    [{ email: 'a b@x.com', feature: 'routes', enabled: true }],
    [{ feature: 'routes', enabled: true }],
    [null],
    ['x'],
  ])('rejects %j', (body) => {
    expect(parseFeatureInput(body).ok).toBe(false)
  })
})

describe('parseGlobalKeyInput', () => {
  it('accepts a provider and a key', () => {
    expect(parseGlobalKeyInput({ provider: 'openai', apiKey: ' sk-12345678 ' })).toEqual({ ok: true, provider: 'openai', apiKey: 'sk-12345678' })
  })
  it('rejects an unknown provider', () => {
    expect(parseGlobalKeyInput({ provider: 'cohere', apiKey: 'sk-12345678' })).toEqual({ ok: false, error: 'provider' })
  })
  it.each(['', '   ', 'short', 'has space inside', undefined, 42])('rejects the key %j', (apiKey) => {
    expect(parseGlobalKeyInput({ provider: 'openai', apiKey })).toEqual({ ok: false, error: 'key' })
  })
})

describe('parseLimitInput', () => {
  const id = '3f8c0a1e-5b7d-4c2a-9e11-0a1b2c3d4e5f'
  it('accepts a global cap, a user cap and null', () => {
    expect(parseLimitInput({ scope: 'global', cap: 40 })).toEqual({ ok: true, scope: 'global', cap: 40 })
    expect(parseLimitInput({ scope: 'global', cap: null })).toEqual({ ok: true, scope: 'global', cap: null })
    expect(parseLimitInput({ scope: 'user', userId: id.toUpperCase(), cap: 0 })).toEqual({ ok: true, scope: 'user', userId: id, cap: 0 })
  })
  it.each([
    [{ scope: 'global', cap: -1 }],
    [{ scope: 'global', cap: 100001 }],
    [{ scope: 'global', cap: 1.5 }],
    [{ scope: 'global', cap: '5' }],
    [{ scope: 'global' }],
    [{ scope: 'user', cap: 5 }],
    [{ scope: 'user', userId: 'abc', cap: 5 }],
    [{ scope: 'org', cap: 5 }],
    [null],
  ])('rejects %j', (body) => {
    expect(parseLimitInput(body).ok).toBe(false)
  })
})

describe('parseAthleteActionInput', () => {
  const id = '3f8c0a1e-5b7d-4c2a-9e11-0a1b2c3d4e5f'
  it.each(['disable', 'enable', 'reset_ai'])('accepts %s', (action) => {
    expect(parseAthleteActionInput({ userId: id.toUpperCase(), action })).toEqual({ ok: true, userId: id, action })
  })
  it.each([[{ userId: id, action: 'delete' }], [{ userId: 'x', action: 'disable' }], [{ action: 'disable' }], [{ userId: id }], [null]])('rejects %j', (body) => {
    expect(parseAthleteActionInput(body).ok).toBe(false)
  })
})
