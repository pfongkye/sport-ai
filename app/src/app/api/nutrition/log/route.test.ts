import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'

let current: ReturnType<typeof makeNutritionFake>
let authUser: { id: string; email?: string } | null = null
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    ...(current.client as object),
    auth: { getUser: async () => ({ data: { user: authUser } }) },
  }),
}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }),
    apiLocale: async () => 'en',
  }
})

import { POST, GET, DELETE } from './route'

const LOG_ID = '11111111-1111-4111-8111-111111111111'
const post = (body: unknown) =>
  new Request('http://x/api/nutrition/log', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
const get = (q = '') => new Request(`http://x/api/nutrition/log${q}`)
const del = (q: string) => new Request(`http://x/api/nutrition/log${q}`, { method: 'DELETE' })

beforeEach(() => {
  authUser = { id: 'u1', email: 'test@example.com' }
  current = makeNutritionFake()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/nutrition/log', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await POST(post({ items: [{ name: 'rice', grams: 100 }] }))).status).toBe(401)
  })
  it('recomputes macros server-side and ignores client-supplied ones', async () => {
    const res = await POST(
      post({
        meal_type: 'lunch',
        date: '2025-06-02',
        source: 'photo',
        items: [
          { name: 'cooked rice', grams: 200, macros: { kcal: 9999 }, kcal: 9999, food_id: 'fake' },
          { name: 'dragon stew', grams: 100, macros: { kcal: 5000 } },
        ],
        macros: { kcal: 9999 },
      })
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.items[0]).toMatchObject({ food_id: 'rice_cooked' })
    expect(body.items[0].macros.kcal).toBe(260)
    expect(body.items[1]).toMatchObject({ macros: null, matched: false })
    const row = current.tables.nutrition_logs[0]
    expect(row).toMatchObject({
      user_id: 'u1',
      status: 'confirmed',
      source: 'photo',
      local_date: '2025-06-02',
      meal_type: 'lunch',
      photo_url: null,
    })
    expect((row.macros as { kcal: number }).kcal).toBe(260)
    expect(JSON.stringify(row)).not.toContain('9999')
  })
  it('stores a sanitized display label, never matches on it and ignores a label that is not text', async () => {
    const res = await POST(
      post({
        items: [
          { name: 'cordon bleu', label: 'cordon bleu\u0007 de poulet', grams: 100 },
          { name: 'rice', label: 'dragon stew', grams: 100 },
          { name: 'egg', label: 42, grams: 100 },
          { name: 'cooked rice', label: 'x'.repeat(500), grams: 100 },
        ],
      })
    )
    expect(res.status).toBe(201)
    const items = (await res.json()).items
    expect(items[0]).toMatchObject({ name: 'cordon bleu', label: 'cordon bleu de poulet', food_id: 'cordon_bleu' })
    // The label is display text: a different label does not change which food was matched.
    expect(items[1]).toMatchObject({ label: 'dragon stew', food_id: 'rice_cooked', matched: true })
    expect(items[2].label).toBeUndefined()
    expect(items[3].label).toHaveLength(80)
    expect((current.tables.nutrition_logs[0].items as Array<{ label?: string }>)[0].label).toBe('cordon bleu de poulet')
  })
  it('400 on invalid bodies', async () => {
    for (const b of [{}, { items: [] }, { items: [{ name: 'rice', grams: 0 }] }, { items: [{ name: 'rice', grams: 10 }], meal_type: 'brunch' }, { items: [{ name: 'rice', grams: 10 }], date: 'tomorrow' }]) {
      expect((await POST(post(b))).status).toBe(400)
    }
    const bad = new Request('http://x', { method: 'POST', body: '{' })
    expect((await POST(bad)).status).toBe(400)
  })
  it('500 when the insert fails', async () => {
    const { makeFakeSupabase } = await import('@/lib/plan/__fixtures__/fake-supabase')
    const fake = makeFakeSupabase({ failOn: ['nutrition_logs.insert'] })
    current = { ...fake, client: fake.client } as never
    expect((await POST(post({ items: [{ name: 'rice', grams: 100 }], date: '2025-06-02' }))).status).toBe(500)
  })
})

describe('GET /api/nutrition/log', () => {
  const row = (over: Record<string, unknown>) => ({
    id: LOG_ID,
    user_id: 'u1',
    local_date: '2025-06-02',
    status: 'confirmed',
    logged_at: '2025-06-02T12:00:00Z',
    meal_type: 'lunch',
    macros: { kcal: 500, protein_g: 30, carbs_g: 60, fat_g: 10, fiber_g: 5 },
    items: [],
    ...over,
  })
  it('401 when signed out', async () => {
    authUser = null
    expect((await GET(get())).status).toBe(401)
  })
  it('returns the day logs, totals and the position against the suggested ranges', async () => {
    current = makeNutritionFake({ nutrition_logs: [row({}), row({ id: 'b', user_id: 'other' }), row({ id: 'c', local_date: '2025-06-03' })] })
    const body = await (await GET(get('?date=2025-06-02'))).json()
    expect(body.logs).toHaveLength(1)
    expect(body.totals).toMatchObject({ kcal: 500, protein_g: 30 })
    expect(body.progress.weightKg).toBeNull()
    expect(body.progress.daily.carbs.grams).toBeNull()
    expect(body.progress.position).toEqual({ carbs: null, protein: null })
    const main = body.progress.slots.find((s: { slot: string }) => s.slot === 'main')
    expect(main.intake.kcal).toBe(500)
  })
  it('400 on a bad date', async () => {
    expect((await GET(get('?date=nope'))).status).toBe(400)
  })
})

describe('DELETE /api/nutrition/log', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await DELETE(del(`?id=${LOG_ID}`))).status).toBe(401)
  })
  it('deletes own log, 404 for others or missing, 400 for a bad id', async () => {
    current = makeNutritionFake({ nutrition_logs: [{ id: LOG_ID, user_id: 'u1' }] })
    expect((await DELETE(del('?id=nope'))).status).toBe(400)
    expect((await DELETE(del('?id=22222222-2222-4222-8222-222222222222'))).status).toBe(404)
    expect((await DELETE(del(`?id=${LOG_ID}`))).status).toBe(200)
    expect(current.tables.nutrition_logs).toHaveLength(0)
    expect((await DELETE(del(`?id=${LOG_ID}`))).status).toBe(404)
  })
  it('cannot delete another user log', async () => {
    current = makeNutritionFake({ nutrition_logs: [{ id: LOG_ID, user_id: 'other' }] })
    expect((await DELETE(del(`?id=${LOG_ID}`))).status).toBe(404)
    expect(current.tables.nutrition_logs).toHaveLength(1)
  })
})
