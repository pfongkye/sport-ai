import { describe, it, expect } from 'vitest'
import { isAiConfigured } from './provider'

describe('isAiConfigured', () => {
  it('is true with the athlete key or the system key of the same provider only', () => {
    expect(isAiConfigured('openai', 'sk-user', {})).toBe(true)
    expect(isAiConfigured('openai', null, { OPENAI_API_KEY: 'k' })).toBe(true)
    expect(isAiConfigured('openrouter', null, { OPENAI_API_KEY: 'k' })).toBe(false)
    expect(isAiConfigured('openrouter', null, { OPENROUTER_API_KEY: 'k' })).toBe(true)
    expect(isAiConfigured('anthropic', null, {})).toBe(false)
  })
})
