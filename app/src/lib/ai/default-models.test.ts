import { describe, it, expect, vi, beforeEach } from 'vitest'

let stored: unknown = undefined
let readError: { code: string } | null = null
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => (readError ? { data: null, error: readError } : { data: stored === undefined ? null : { value: stored }, error: null }),
        }),
      }),
    }),
  }),
}))

import { applyAdminDefaults, DEFAULT_MODELS, type AdminDefaultModels } from './models'
import { __setDefaultModels, invalidateDefaultModels, primeDefaultModels, sanitizeDefaultModels } from './default-models'
import { parseDefaultModelsInput } from './settings-validation'

const base = {
  ai_provider: 'openai' as const,
  ai_model: DEFAULT_MODELS.openai,
  ai_model_coach: null,
  ai_model_analyst: null,
  ai_model_nutrition: null,
  ai_model_meal: null,
  ai_model_habits: null,
}
const defaults: AdminDefaultModels = { openai: { default: 'gpt-x', coach: 'gpt-coach', meal: 'gpt-vision' } }

describe('applyAdminDefaults with the ai_model_chosen record', () => {
  it('leaves an athlete who chose alone, even when their model is the built-in default', () => {
    const chosen = { ...base, ai_model_chosen: true }
    expect(applyAdminDefaults(chosen, defaults)).toBe(chosen)
  })
  it('applies to an athlete who never saved their settings', () => {
    const out = applyAdminDefaults({ ...base, ai_model_chosen: false }, defaults)
    expect(out.ai_model).toBe('gpt-x')
    expect(out.ai_model_coach).toBe('gpt-coach')
  })
  it('the record wins over the guess in both directions', () => {
    expect(applyAdminDefaults({ ...base, ai_model: 'gpt-other', ai_model_chosen: false }, defaults).ai_model).toBe('gpt-x')
    const chosenOther = { ...base, ai_model: 'gpt-other', ai_model_chosen: true }
    expect(applyAdminDefaults(chosenOther, defaults)).toBe(chosenOther)
  })
})

describe('applyAdminDefaults without the record (migration 034 not applied)', () => {
  it('fills the model and the empty role columns for an athlete on the built-in default', () => {
    const out = applyAdminDefaults(base, defaults)
    expect(out.ai_model).toBe('gpt-x')
    expect(out.ai_model_coach).toBe('gpt-coach')
    expect(out.ai_model_meal).toBe('gpt-vision')
    expect(out.ai_model_analyst).toBeNull()
  })
  it('keeps an athlete role override', () => {
    const out = applyAdminDefaults({ ...base, ai_model_coach: 'mine' }, defaults)
    expect(out.ai_model_coach).toBe('mine')
    expect(out.ai_model).toBe('gpt-x')
  })
  it('leaves an athlete who picked a model completely alone', () => {
    const chosen = { ...base, ai_model: 'gpt-chosen' }
    expect(applyAdminDefaults(chosen, defaults)).toBe(chosen)
  })
  it('only applies the defaults of the athlete provider', () => {
    const anthropic = { ...base, ai_provider: 'anthropic' as const, ai_model: DEFAULT_MODELS.anthropic }
    expect(applyAdminDefaults(anthropic, defaults)).toBe(anthropic)
  })
  it('does nothing without defaults and never mutates the input', () => {
    expect(applyAdminDefaults(base, {})).toBe(base)
    const copy = { ...base }
    applyAdminDefaults(base, defaults)
    expect(base).toEqual(copy)
  })
  it('a role default alone keeps ai_model', () => {
    const out = applyAdminDefaults(base, { openai: { coach: 'gpt-coach' } })
    expect(out.ai_model).toBe(DEFAULT_MODELS.openai)
    expect(out.ai_model_coach).toBe('gpt-coach')
  })
})

describe('sanitizeDefaultModels', () => {
  it('drops unknown providers, unknown keys, non-strings and invalid ids', () => {
    expect(
      sanitizeDefaultModels({
        openai: { default: ' gpt-x ', coach: 'bad id', meal: 5, other: 'x', analyst: 'org/model' },
        cohere: { default: 'x' },
        openrouter: { default: 'org/model' },
      })
    ).toEqual({ openai: { default: 'gpt-x' }, openrouter: { default: 'org/model' } })
    expect(sanitizeDefaultModels(null)).toEqual({})
    expect(sanitizeDefaultModels('x')).toEqual({})
  })
})

describe('primeDefaultModels', () => {
  beforeEach(() => {
    stored = undefined
    readError = null
    __setDefaultModels({})
    invalidateDefaultModels()
  })
  it('loads from app_settings and sanitizes', async () => {
    stored = { openai: { default: 'gpt-x', coach: 'bad id' } }
    expect(await primeDefaultModels()).toEqual({ openai: { default: 'gpt-x' } })
  })
  it('is empty when the table cannot be read (migration 033 missing)', async () => {
    readError = { code: '42P01' }
    expect(await primeDefaultModels()).toEqual({})
  })
})

describe('parseDefaultModelsInput', () => {
  it('accepts valid ids and drops blank ones', () => {
    expect(parseDefaultModelsInput({ provider: 'openai', models: { default: ' gpt-x ', coach: '', meal: null } })).toEqual({
      ok: true,
      provider: 'openai',
      models: { default: 'gpt-x' },
    })
  })
  it('accepts vendor/model only for OpenRouter', () => {
    expect(parseDefaultModelsInput({ provider: 'openrouter', models: { coach: 'openai/gpt-5-mini' } }).ok).toBe(true)
    expect(parseDefaultModelsInput({ provider: 'openai', models: { coach: 'openai/gpt-5-mini' } })).toEqual({ ok: false, error: 'model' })
  })
  it.each([
    [{ provider: 'cohere', models: {} }, 'provider'],
    [{ models: {} }, 'provider'],
    [{ provider: 'openai', models: { coach: 'has space' } }, 'model'],
    [{ provider: 'openai', models: { coach: 5 } }, 'model'],
    [{ provider: 'openai', models: { coach: 'x'.repeat(101) } }, 'model'],
  ])('rejects %j', (body, error) => {
    expect(parseDefaultModelsInput(body)).toEqual({ ok: false, error })
  })
  it('ignores unknown keys', () => {
    expect(parseDefaultModelsInput({ provider: 'openai', models: { telepathy: 'x' } })).toEqual({ ok: true, provider: 'openai', models: {} })
  })
})
