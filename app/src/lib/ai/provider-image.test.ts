import { describe, it, expect } from 'vitest'
import { IMAGE_MODELS, resolveImageModel } from './provider'

const modelId = (r: ReturnType<typeof resolveImageModel>) => (r?.model as { modelId: string } | undefined)?.modelId

describe('IMAGE_MODELS', () => {
  it('maps OpenAI and Google only', () => {
    expect(IMAGE_MODELS).toEqual({ openai: 'gpt-image-1', google: 'gemini-2.5-flash-image' })
  })
})

describe('resolveImageModel', () => {
  it('uses the user key with the user provider', () => {
    const r = resolveImageModel('openai', 'sk-user', {})
    expect(r).toMatchObject({ provider: 'openai', source: 'user' })
    expect(modelId(r)).toBe('gpt-image-1')
    const g = resolveImageModel('google', 'g-user', {})
    expect(g).toMatchObject({ provider: 'google', source: 'user' })
    expect(modelId(g)).toBe('gemini-2.5-flash-image')
  })
  it('Anthropic and Mistral fall back to the system OpenAI key, then the Google key', () => {
    expect(resolveImageModel('anthropic', 'k', { OPENAI_API_KEY: 'o', GOOGLE_GENERATIVE_AI_API_KEY: 'g' })).toMatchObject({
      provider: 'openai',
      source: 'system',
    })
    expect(resolveImageModel('mistral', 'k', { GOOGLE_GENERATIVE_AI_API_KEY: 'g' })).toMatchObject({
      provider: 'google',
      source: 'system',
    })
  })
  it('a user without their own key uses a system key', () => {
    expect(resolveImageModel('openai', null, { OPENAI_API_KEY: 'o' })).toMatchObject({ source: 'system' })
  })
  it('returns null (placeholder stays) when no key exists', () => {
    expect(resolveImageModel('anthropic', 'k', {})).toBeNull()
    expect(resolveImageModel(null, null, {})).toBeNull()
  })
})
