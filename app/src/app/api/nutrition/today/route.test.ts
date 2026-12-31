import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'
import { SEED_TRANSLATIONS_FR } from '@/lib/nutrition/seed-recipes-fr'

let current: ReturnType<typeof makeNutritionFake>
let authUser: { id: string; email?: string } | null = null
let locale = 'en'
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    ...(current.client as object),
    auth: { getUser: async () => ({ data: { user: authUser } }) },
  }),
}))
const scheduled = vi.hoisted(() => vi.fn())
vi.mock('@/lib/nutrition/images-server', async (orig) => ({
  ...(await orig<typeof import('@/lib/nutrition/images-server')>()),
  scheduleRecipeImages: (...a: unknown[]) => scheduled(...a),
}))
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }),
    apiLocale: async () => locale,
  }
})

import { GET } from './route'

beforeEach(() => {
  authUser = { id: 'u1', email: 'test@example.com' }
  locale = 'en'
  current = makeNutritionFake()
  scheduled.mockClear()
})

describe('GET /api/nutrition/today', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await GET()).status).toBe(401)
  })
  it('returns day type, targets, a timeline with recipes and logs suggestions', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.dayType).toBe('rest')
    expect(body.weightKg).toBeNull()
    expect(body.daily.load).toBe('light')
    expect(body.daily.carbs).toEqual({ perKg: { min: 3, max: 5 }, grams: null })
    expect(body.daily).not.toHaveProperty('kcal')
    expect(body.hydration.beforeMl).toBeNull()
    expect(body.duringExercise).toEqual([])
    expect(body.timeline.length).toBeGreaterThan(0)
    for (const t of body.timeline) {
      expect(t.recipe.slot).toBe(t.slot)
      expect(t.recipe.why).toBeTruthy()
    }
    expect(current.tables.recipe_suggestions).toHaveLength(body.timeline.length)
  })
  it('returns grams and millilitres when the profile has a weight', async () => {
    current = makeNutritionFake({ profiles: [{ id: 'u1', weight_kg: 70 }] })
    const body = await (await GET()).json()
    expect(body.weightKg).toBe(70)
    expect(body.daily.carbs.grams).toEqual({ min: 210, max: 350 })
    expect(body.hydration.beforeMl).toEqual({ min: 350, max: 700 })
  })
  it('exposes whyParts and hasImage, and schedules generation only for recipes without an image', async () => {
    const body = await (await GET()).json()
    for (const t of body.timeline) {
      expect(t.recipe.whyParts).toMatchObject({ slot: t.slot, dayType: 'rest' })
      expect(t.recipe.hasImage).toBe(false)
    }
    expect(scheduled).toHaveBeenCalledOnce()
    const [uid, recipes] = scheduled.mock.calls[0]
    expect(uid).toBe('u1')
    expect((recipes as Array<{ id: string }>).map((r) => r.id)).toEqual(body.timeline.map((t: { recipe: { id: string } }) => t.recipe.id))
  })
  it('reports hasImage once image_path is set', async () => {
    for (const r of current.tables.recipes) r.image_path = `${r.id}.png`
    const body = await (await GET()).json()
    expect(body.timeline.every((t: { recipe: { hasImage: boolean } }) => t.recipe.hasImage)).toBe(true)
    expect(scheduled.mock.calls[0][1]).toEqual([])
  })
  it('returns French titles for a French request without a model call', async () => {
    locale = 'fr'
    current = makeNutritionFake({
      recipe_translations: SEED_TRANSLATIONS_FR.map((t) => ({ ...t, recipe_id: t.recipeId, source: 'seed' })),
    })
    const body = await (await GET()).json()
    for (const t of body.timeline) {
      expect(t.recipe.title).toBe(SEED_TRANSLATIONS_FR.find((x) => x.recipeId === t.recipe.id)!.title)
      expect(t.recipe.translationPending).toBeUndefined()
    }
  })
})
