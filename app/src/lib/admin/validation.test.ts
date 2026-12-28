import { describe, it, expect } from 'vitest'
import { parseFeatureInput, parseGlobalKeyInput } from './validation'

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
