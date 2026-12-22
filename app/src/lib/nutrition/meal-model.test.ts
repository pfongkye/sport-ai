import { describe, it, expect, vi } from 'vitest'

let settings: Record<string, unknown> | null = null
const resolveModel = vi.fn((...a: unknown[]) => ({ built: a }))

vi.mock('@/lib/ai/provider', async () => {
  const models = await import('@/lib/ai/models')
  return {
    modelForRole: models.modelForRole,
    resolveUserAISettings: async () => ({ settings, userApiKey: 'user-key' }),
    resolveModel: (...a: unknown[]) => resolveModel(...a),
  }
})

import { resolveMealModel } from './meal-analysis'

describe('resolveMealModel', () => {
  it('uses the meal override with the same provider and key', async () => {
    settings = { ai_provider: 'openrouter', ai_model: 'mistralai/mistral-small-2603', ai_model_meal: 'google/gemini-3.5-flash-lite' }
    const r = await resolveMealModel('u1')
    expect(r.modelId).toBe('google/gemini-3.5-flash-lite')
    expect(resolveModel).toHaveBeenCalledWith('openrouter', 'google/gemini-3.5-flash-lite', 'user-key')
  })
  it('falls back to the athlete model without an override', async () => {
    settings = { ai_provider: 'openrouter', ai_model: 'mistralai/mistral-small-2603', ai_model_meal: null }
    expect((await resolveMealModel('u1')).modelId).toBe('mistralai/mistral-small-2603')
  })
})
