import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'
import { SEED_RECIPES } from '@/lib/nutrition/seed-recipes'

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

import { POST } from './route'

const id = SEED_RECIPES[0].id
const slot = SEED_RECIPES[0].meal_slot
const req = (body: unknown, raw = false) =>
  new Request('http://x/api/nutrition/skip', { method: 'POST', body: raw ? (body as string) : JSON.stringify(body) })

beforeEach(() => {
  authUser = { id: 'u1', email: 'test@example.com' }
  current = makeNutritionFake()
})

describe('POST /api/nutrition/skip', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await POST(req({ recipeId: id, slot }))).status).toBe(401)
  })
  it('400 on bad JSON, bad id or bad slot', async () => {
    expect((await POST(req('{no', true))).status).toBe(400)
    expect((await POST(req({ recipeId: 'x', slot }))).status).toBe(400)
    expect((await POST(req({ recipeId: id, slot: 'brunch' }))).status).toBe(400)
  })
  it('404 for a recipe the user cannot see', async () => {
    const res = await POST(req({ recipeId: '00000000-0000-4000-8000-000000000000', slot }))
    expect(res.status).toBe(404)
  })
  it('creates a skipped suggestion row when none was logged', async () => {
    const res = await POST(req({ recipeId: id, slot }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ recipeId: id, slot, skipped: true })
    expect(current.tables.recipe_suggestions).toMatchObject([
      { user_id: 'u1', recipe_id: id, meal_slot: slot, action: 'skipped' },
    ])
  })
  it('updates the logged suggestion to skipped and is idempotent', async () => {
    const today = (await (await import('@/lib/nutrition/service')).fuelingContext(current.client, 'u1')).date
    current.tables.recipe_suggestions = [
      { id: 's1', user_id: 'u1', recipe_id: id, suggested_date: today, meal_slot: slot, day_type: 'rest', action: 'suggested' },
    ]
    await POST(req({ recipeId: id, slot }))
    await POST(req({ recipeId: id, slot }))
    expect(current.tables.recipe_suggestions).toHaveLength(1)
    expect(current.tables.recipe_suggestions[0].action).toBe('skipped')
  })
})
