import { describe, it, expect } from 'vitest'
import { modelForRole, modelLabel, rolesForFeatures, suggestionsForRole, DEFAULT_MODELS } from './models'

describe('modelForRole', () => {
  const base = { ai_provider: 'openrouter' as const, ai_model: 'mistralai/mistral-small-2603' }

  it('uses the athlete model when the role has no override', () => {
    expect(modelForRole({ ...base, ai_model_meal: null }, 'meal')).toEqual({
      provider: 'openrouter',
      modelId: 'mistralai/mistral-small-2603',
    })
  })

  it('uses the role override on the same provider, only for that role', () => {
    const s = { ...base, ai_model_meal: 'google/gemini-3.5-flash-lite' }
    expect(modelForRole(s, 'meal')).toEqual({ provider: 'openrouter', modelId: 'google/gemini-3.5-flash-lite' })
    expect(modelForRole(s, 'coach').modelId).toBe('mistralai/mistral-small-2603')
  })

  it('has its own slot for the habits agent', () => {
    const s = { ...base, ai_model_habits: 'openai/gpt-5-mini' }
    expect(modelForRole(s, 'habits').modelId).toBe('openai/gpt-5-mini')
    expect(modelForRole(base, 'habits').modelId).toBe(base.ai_model)
  })

  it('treats a blank override as unset and falls back to the provider default without settings', () => {
    expect(modelForRole({ ...base, ai_model_coach: '  ' }, 'coach').modelId).toBe(base.ai_model)
    expect(modelForRole(null, 'analyst')).toEqual({ provider: 'openai', modelId: DEFAULT_MODELS.openai })
  })
})

describe('suggestionsForRole', () => {
  it('lists only image-capable OpenRouter ids for the meal slot, everything for other roles', () => {
    const meal = suggestionsForRole('openrouter', 'meal').map((m) => m.id)
    expect(meal).toContain('google/gemini-3.5-flash-lite')
    expect(meal).toContain('anthropic/claude-haiku-4.5')
    expect(meal).not.toContain('deepseek/deepseek-v4-flash')
    expect(suggestionsForRole('openrouter', 'coach').map((m) => m.id)).toContain('deepseek/deepseek-v4-flash')
  })
})

describe('rolesForFeatures', () => {
  it('always has coach, analyst and habits; nutrition and meal need the nutrition feature', () => {
    expect(rolesForFeatures({ routes: true, nutrition: false })).toEqual(['coach', 'analyst', 'habits'])
    expect(rolesForFeatures({ routes: false, nutrition: true })).toEqual(['coach', 'analyst', 'nutrition', 'meal', 'habits'])
    expect(rolesForFeatures({ routes: false, nutrition: false })).toEqual(['coach', 'analyst', 'habits'])
  })
})

describe('modelLabel', () => {
  it('drops the photo hints without meal analysis and keeps the other text', () => {
    expect(modelLabel('Mistral Small 4 (default, photos)', false)).toBe('Mistral Small 4 (default)')
    expect(modelLabel('GPT-5 Mini (photos)', false)).toBe('GPT-5 Mini')
    expect(modelLabel('DeepSeek V4 Flash (open-weight, no photos)', false)).toBe('DeepSeek V4 Flash (open-weight)')
    expect(modelLabel('GPT-4o Mini (older, still works)', false)).toBe('GPT-4o Mini (older, still works)')
    expect(modelLabel('GPT-5 Mini (photos)', true)).toBe('GPT-5 Mini (photos)')
  })
})
