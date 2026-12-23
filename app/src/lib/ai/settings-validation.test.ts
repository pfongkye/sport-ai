import { describe, it, expect } from 'vitest'
import { keyHint, parseAISettingsInput, parseRoleModelsInput } from './settings-validation'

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

describe('parseRoleModelsInput', () => {
  it('maps missing, null and blank to no override and trims ids', () => {
    expect(parseRoleModelsInput({ coach: ' openai/gpt-5-mini ', analyst: '', nutrition: null }, 'openrouter')).toEqual({
      ok: true,
      models: { coach: 'openai/gpt-5-mini', analyst: null, nutrition: null, meal: null, habits: null },
    })
  })
  it('rejects bad charset, length and non-strings, naming the role', () => {
    expect(parseRoleModelsInput({ meal: 'a b' }, 'openrouter')).toEqual({ ok: false, role: 'meal' })
    expect(parseRoleModelsInput({ coach: 'x'.repeat(101) }, 'openrouter')).toEqual({ ok: false, role: 'coach' })
    expect(parseRoleModelsInput({ analyst: 5 }, 'openrouter')).toEqual({ ok: false, role: 'analyst' })
  })
  it('accepts vendor/model ids only for OpenRouter', () => {
    expect(parseRoleModelsInput({ meal: 'google/gemini-3.5-flash-lite' }, 'openai')).toEqual({ ok: false, role: 'meal' })
    expect(parseRoleModelsInput({ meal: 'gpt-4o-mini' }, 'openai')).toMatchObject({ ok: true })
  })
})

describe('parseRoleModelsInput with limited roles', () => {
  const roles = ['coach', 'analyst', 'habits'] as const
  it('returns only the allowed roles', () => {
    expect(parseRoleModelsInput({ coach: 'gpt-4o' }, 'openai', roles)).toEqual({
      ok: true,
      models: { coach: 'gpt-4o', analyst: null, habits: null },
    })
  })
  it('ignores blank values for a disabled role and refuses a real one', () => {
    expect(parseRoleModelsInput({ meal: '  ', nutrition: null }, 'openai', roles)).toMatchObject({ ok: true })
    expect(parseRoleModelsInput({ meal: 'gpt-4o' }, 'openai', roles)).toEqual({ ok: false, role: 'meal' })
  })
})
