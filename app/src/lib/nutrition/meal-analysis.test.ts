import { describe, it, expect, vi } from 'vitest'
import { identifyMeal, mealSystemPrompt, modelSupportsVision, analyzeMeal, MealAnalysisError, type IdentifyDeps } from './meal-analysis'

const deps = (object: unknown, over: Partial<IdentifyDeps> = {}) => {
  const generate = vi.fn(async (args: Record<string, unknown>) => (void args, { object }))
  return { generate, d: { provider: 'openai', modelId: 'gpt-4o', model: {}, generate, ...over } as IdentifyDeps }
}
const IMG = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/jpeg' }

describe('modelSupportsVision', () => {
  it('knows vision and text-only models', () => {
    expect(modelSupportsVision('openai', 'gpt-4o-mini')).toBe(true)
    expect(modelSupportsVision('openai', 'gpt-3.5-turbo')).toBe(false)
    expect(modelSupportsVision('anthropic', 'claude-3-5-sonnet-20241022')).toBe(true)
    expect(modelSupportsVision('google', 'gemini-1.5-flash')).toBe(true)
    expect(modelSupportsVision('mistral', 'mistral-large-latest')).toBe(false)
    expect(modelSupportsVision('mistral', 'pixtral-12b-2409')).toBe(true)
    expect(modelSupportsVision('mistral', 'mistral-small-2603')).toBe(true)
    expect(modelSupportsVision('mistral', 'mistral-small-2506')).toBe(true)
    expect(modelSupportsVision('mistral', 'mistral-small-2501')).toBe(false)
    expect(modelSupportsVision('mistral', 'mistral-small-2409')).toBe(false)
    expect(modelSupportsVision('openrouter', 'mistralai/mistral-small-2501')).toBe(false)
  })
  it('accepts suggested OpenRouter ids marked photos and rejects those marked no photos', () => {
    for (const id of [
      'mistralai/mistral-small-2603', 'openai/gpt-5.4-nano', 'openai/gpt-5-mini', 'google/gemini-3.1-flash-lite',
      'google/gemini-3.5-flash-lite', 'qwen/qwen3.8-flash', 'z-ai/glm-5.3-flash', 'qwen/qwen3-vl-235b-a22b-instruct',
      'meta-llama/llama-4-maverick', 'moonshotai/kimi-k2.6', 'anthropic/claude-haiku-4.5', 'openai/gpt-5.4-mini',
      'openai/gpt-4o-mini', 'qwen/qwen3.6-flash', 'z-ai/glm-4.6v',
    ]) expect(modelSupportsVision('openrouter', id), id).toBe(true)
    for (const id of ['deepseek/deepseek-v4-flash', 'openai/gpt-oss-120b', 'meta-llama/llama-3.3-70b-instruct', 'moonshotai/kimi-k2', 'z-ai/glm-4.6', 'qwen/qwen3-235b-a22b'])
      expect(modelSupportsVision('openrouter', id), id).toBe(false)
  })
})

describe('identifyMeal', () => {
  it('returns name, grams and confidence only and ignores macros the model adds', async () => {
    const { d, generate } = deps({
      items: [{ name: 'cooked rice', grams: 200, confidence: 0.9, kcal: 9999, macros: { kcal: 9999 }, protein_g: 80 }],
    })
    const out = await identifyMeal({ text: '200g of rice' }, d)
    expect(out).toEqual([{ name: 'cooked rice', grams: 200, confidence: 0.9 }])
    expect(JSON.stringify(out)).not.toContain('9999')
    const args = generate.mock.calls[0][0] as { system: string; schema: { shape: Record<string, unknown> } }
    expect(args.system).toMatch(/Never output calories/)
  })
  it('sends the image as a message part', async () => {
    const { d, generate } = deps({ items: [{ name: 'pizza', grams: 250, confidence: 0.7 }] })
    await identifyMeal({ image: IMG }, d)
    const msg = (generate.mock.calls[0][0] as { messages: Array<{ content: Array<{ type: string }> }> }).messages[0]
    expect(msg.content.map((c) => c.type)).toEqual(['text', 'image'])
  })
  it('errors clearly when the model has no vision, without calling it', async () => {
    const { d, generate } = deps({ items: [] }, { modelId: 'gpt-3.5-turbo' })
    await expect(identifyMeal({ image: IMG }, d)).rejects.toMatchObject({ code: 'no_vision' })
    expect(generate).not.toHaveBeenCalled()
    // text-only meals work on any model
    const ok = deps({ items: [{ name: 'egg', grams: 60, confidence: 1 }] }, { modelId: 'gpt-3.5-turbo' })
    await expect(identifyMeal({ text: 'an egg' }, ok.d)).resolves.toHaveLength(1)
  })
  it('maps empty, invalid and failing model results to errors', async () => {
    await expect(identifyMeal({ text: 'x' }, deps({ items: [] }).d)).rejects.toMatchObject({ code: 'nothing_found' })
    await expect(identifyMeal({ text: 'x' }, deps({ items: [{ name: 'a', grams: -3, confidence: 2 }] }).d)).rejects.toMatchObject({ code: 'model_failed' })
    const boom = { provider: 'openai', modelId: 'gpt-4o', model: {}, generate: async () => { throw new Error('down') } } as IdentifyDeps
    const err = await identifyMeal({ text: 'x' }, boom).catch((e) => e)
    expect(err).toBeInstanceOf(MealAnalysisError)
    expect(err.code).toBe('model_failed')
    await expect(identifyMeal({}, deps({}).d)).rejects.toMatchObject({ code: 'nothing_found' })
  })
})

describe('labels and prompt language', () => {
  it('keeps a sanitized label next to the English name and drops an empty one', async () => {
    const { d } = deps({
      items: [
        { name: 'cooked rice', label: ' riz\u0000 cuit ', grams: 150, confidence: 0.9 },
        { name: 'egg', label: '\u0007', grams: 60, confidence: 0.9 },
        { name: 'bacon', grams: 30, confidence: 0.9 },
      ],
    })
    const out = await identifyMeal({ text: 'riz, oeuf, bacon', locale: 'fr' }, d)
    expect(out).toEqual([
      { name: 'cooked rice', label: 'riz cuit', grams: 150, confidence: 0.9 },
      { name: 'egg', grams: 60, confidence: 0.9 },
      { name: 'bacon', grams: 30, confidence: 0.9 },
    ])
  })
  it('asks for English names and a label in the saved language, English by default', async () => {
    const fr = mealSystemPrompt('fr')
    expect(fr).toMatch(/label: .* in French/)
    expect(fr).toMatch(/name: .* in English/)
    expect(mealSystemPrompt('en')).toMatch(/label: .* in English/)
    expect(mealSystemPrompt(undefined)).toMatch(/label: .* in English/)
    expect(mealSystemPrompt('de')).toMatch(/label: .* in English/)
    const { d, generate } = deps({ items: [{ name: 'egg', grams: 60, confidence: 1 }] })
    await identifyMeal({ text: 'un oeuf', locale: 'fr' }, d)
    expect((generate.mock.calls[0][0] as { system: string }).system).toBe(fr)
  })
  it('lists the table food names so the model reuses names the table can match', () => {
    const p = mealSystemPrompt('fr')
    for (const n of ['cooked rice', 'cordon bleu', 'pork sausage', 'egg noodles']) expect(p).toContain(n)
  })
})

describe('analyzeMeal', () => {
  it('computes macros in code and flags unknown foods; model macros never reach the result', async () => {
    const { d } = deps({
      items: [
        { name: 'rice', grams: 100, confidence: 0.9, kcal: 5000 },
        { name: 'dragon stew', grams: 100, confidence: 0.4, kcal: 5000 },
      ],
    })
    const items = await analyzeMeal('u1', { text: 'rice and dragon stew' }, d)
    expect(items[0].macros?.kcal).toBe(130)
    expect(items[1]).toMatchObject({ macros: null, matched: false, food_id: null })
  })
})
