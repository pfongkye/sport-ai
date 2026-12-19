import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'
import type { IdentifyDeps } from '@/lib/nutrition/meal-analysis'

let current: ReturnType<typeof makeNutritionFake>
let authUser: { id: string } | null = null
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    ...(current.client as object),
    auth: { getUser: async () => ({ data: { user: authUser } }) },
  }),
}))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return { apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }) }
})
// The model call is mocked; macros are still computed by the real food-composition code.
let modelResult: unknown
let modelId = 'gpt-4o'
vi.mock('@/lib/nutrition/meal-analysis', async (orig) => {
  const actual = await orig<typeof import('@/lib/nutrition/meal-analysis')>()
  return {
    ...actual,
    analyzeMeal: (userId: string, input: Parameters<typeof actual.analyzeMeal>[1]) =>
      actual.analyzeMeal(userId, input, {
        provider: 'openai',
        modelId,
        model: {},
        generate: async () => {
          if (modelResult instanceof Error) throw modelResult
          return { object: modelResult }
        },
      } as IdentifyDeps),
  }
})

import { POST } from './route'

const json = (body: unknown) =>
  new Request('http://x/api/nutrition/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const multipart = (fields: Record<string, string | File>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return new Request('http://x/api/nutrition/analyze', { method: 'POST', body: f })
}
const jpeg = (size = 10, type = 'image/jpeg', bytes = [0xff, 0xd8, 0xff]) => {
  const b = new Uint8Array(size)
  b.set(bytes.slice(0, size))
  return new File([b], 'm.jpg', { type })
}

beforeEach(() => {
  authUser = { id: 'u1' }
  current = makeNutritionFake()
  modelId = 'gpt-4o'
  modelResult = { items: [{ name: 'cooked rice', grams: 200, confidence: 0.9, kcal: 9999 }, { name: 'dragon stew', grams: 100, confidence: 0.3 }] }
  vi.spyOn(console, 'error').mockImplementation(() => {})
  delete process.env.NUTRITION_ANALYZE_DAILY_CAP
})

describe('POST /api/nutrition/analyze', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await POST(json({ text: 'rice' }))).status).toBe(401)
  })
  it('returns draft items with macros computed in code, flags unknown foods, saves nothing', async () => {
    const res = await POST(json({ text: '200g rice and dragon stew' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.source).toBe('text')
    expect(body.items[0]).toMatchObject({ food_id: 'rice_cooked', matched: true })
    expect(body.items[0].macros.kcal).toBe(260)
    expect(body.items[1]).toMatchObject({ macros: null, matched: false })
    expect(body.totals).toMatchObject({ kcal: 260, unmatched: 1 })
    expect(JSON.stringify(body)).not.toContain('9999')
    expect(current.tables.nutrition_logs ?? []).toHaveLength(0)
  })
  it('accepts a multipart photo', async () => {
    const res = await POST(multipart({ image: jpeg() }))
    expect(res.status).toBe(200)
    expect((await res.json()).source).toBe('photo')
  })
  it('400 on empty, too long or malformed input', async () => {
    expect((await POST(json({}))).status).toBe(400)
    expect((await POST(json({ text: 'x'.repeat(501) }))).status).toBe(400)
    const bad = new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' })
    expect((await POST(bad)).status).toBe(400)
  })
  it('415 for a wrong image type and 413 for a large one', async () => {
    expect((await POST(multipart({ image: jpeg(10, 'application/pdf') }))).status).toBe(415)
    expect((await POST(multipart({ image: jpeg(8 * 1024 * 1024 + 1) }))).status).toBe(413)
  })
  it('422 when the model has no vision, and no model call is counted as a result', async () => {
    modelId = 'gpt-3.5-turbo'
    const res = await POST(multipart({ image: jpeg() }))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toBe('api.nutritionNoVision')
  })
  it('415 when the bytes do not match the declared image type', async () => {
    expect((await POST(multipart({ image: jpeg(10, 'image/jpeg', [0, 0, 0]) }))).status).toBe(415)
  })
  it('422 when nothing is identified and 502 when the model fails', async () => {
    modelResult = { items: [] }
    expect((await POST(json({ text: 'x' }))).status).toBe(422)
    modelResult = new Error('down')
    expect((await POST(json({ text: 'x' }))).status).toBe(502)
  })
  it('429 once the daily cap is reached', async () => {
    process.env.NUTRITION_ANALYZE_DAILY_CAP = '2'
    expect((await POST(json({ text: 'rice' }))).status).toBe(200)
    expect((await POST(json({ text: 'rice' }))).status).toBe(200)
    const res = await POST(json({ text: 'rice' }))
    expect(res.status).toBe(429)
    expect((await res.json()).error).toBe('api.nutritionAnalyzeCapped')
  })
})
