import { describe, it, expect } from 'vitest'
import { keyHint, parseAISettingsInput } from './settings-validation'

describe('parseAISettingsInput', () => {
  it('accepts openrouter with a model and key (also the older gpt-4o-mini id), trimming the key', () => {
    expect(parseAISettingsInput({ provider: 'openrouter', model: 'openai/gpt-4o-mini', apiKey: '  sk-or-v1-abcdef  ' })).toEqual({
      ok: true,
      provider: 'openrouter',
      model: 'openai/gpt-4o-mini',
      apiKey: 'sk-or-v1-abcdef',
    })
  })
  it('blank key means keep the saved key; blank model uses the default', () => {
    expect(parseAISettingsInput({ provider: 'openrouter', model: ' ', apiKey: '' })).toEqual({
      ok: true,
      provider: 'openrouter',
      model: 'mistralai/mistral-small-2603',
      apiKey: undefined,
    })
  })
  it('rejects bad input', () => {
    expect(parseAISettingsInput({ provider: 'nope' })).toEqual({ ok: false, error: 'provider' })
    expect(parseAISettingsInput(null)).toEqual({ ok: false, error: 'provider' })
    expect(parseAISettingsInput({ provider: 'openai', model: 'a b' })).toEqual({ ok: false, error: 'model' })
    expect(parseAISettingsInput({ provider: 'openai', model: 'x'.repeat(101) })).toEqual({ ok: false, error: 'model' })
    expect(parseAISettingsInput({ provider: 'openai', apiKey: 'short' })).toEqual({ ok: false, error: 'key' })
    expect(parseAISettingsInput({ provider: 'openai', apiKey: 'has space inside' })).toEqual({ ok: false, error: 'key' })
    expect(parseAISettingsInput({ provider: 'openai', apiKey: 'k'.repeat(513) })).toEqual({ ok: false, error: 'key' })
    expect(parseAISettingsInput({ provider: 'openai', apiKey: 12345678 })).toEqual({ ok: false, error: 'key' })
  })
})

describe('keyHint', () => {
  it('returns only the last 4 characters', () => {
    expect(keyHint('sk-or-v1-secretabcd')).toBe('abcd')
    expect(keyHint(null)).toBeNull()
  })
})
