import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'
import { SEED_RECIPES } from '@/lib/nutrition/seed-recipes'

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

import { GET } from './route'

beforeEach(() => {
  authUser = { id: 'u1' }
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
})
