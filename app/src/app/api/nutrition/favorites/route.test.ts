import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'
import { SEED_RECIPES } from '@/lib/nutrition/seed-recipes'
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
  current = makeNutritionFake({
    recipe_likes: [
      { user_id: 'u1', recipe_id: SEED_RECIPES[3].id, created_at: '2025-01-01' },
      { user_id: 'u2', recipe_id: SEED_RECIPES[4].id, created_at: '2025-01-01' },
    ],
  })
})

describe('GET /api/nutrition/favorites', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await GET()).status).toBe(401)
  })
  it('returns only the caller liked recipes', async () => {
    const body = await (await GET()).json()
    expect(body.recipes.map((r: { id: string }) => r.id)).toEqual([SEED_RECIPES[3].id])
  })
  it('returns favorites in the request language when a translation exists', async () => {
    locale = 'fr'
    current = makeNutritionFake({
      recipe_likes: [{ user_id: 'u1', recipe_id: SEED_RECIPES[3].id, created_at: '2025-01-01' }],
      recipe_translations: SEED_TRANSLATIONS_FR.map((t) => ({ ...t, recipe_id: t.recipeId, source: 'seed' })),
    })
    const body = await (await GET()).json()
    expect(body.recipes[0].title).toBe(SEED_TRANSLATIONS_FR[3].title)
    expect(body.recipes[0].steps).toEqual(SEED_TRANSLATIONS_FR[3].steps)
    expect(body.recipes[0].macros).toEqual(SEED_RECIPES[3].macros)
    expect(body.pendingTranslationIds).toEqual([])
  })
  it('keeps the base text and lists the id as pending when there is no translation', async () => {
    locale = 'fr'
    vi.stubEnv('NUTRITION_TRANSLATIONS_DISABLED', '')
    const body = await (await GET()).json()
    expect(body.recipes[0].title).toBe(SEED_RECIPES[3].title)
    expect(body.pendingTranslationIds).toEqual([SEED_RECIPES[3].id])
    vi.unstubAllEnvs()
  })
})
