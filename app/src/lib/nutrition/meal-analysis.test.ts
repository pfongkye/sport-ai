import { describe, it, expect, vi } from 'vitest'
import { identifyMeal, modelSupportsVision, analyzeMeal, MealAnalysisError, type IdentifyDeps } from './meal-analysis'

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
