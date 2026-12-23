import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeNutritionFake } from '@/lib/nutrition/__fixtures__'
import { SEED_RECIPES } from '@/lib/nutrition/seed-recipes'
import { SEED_TRANSLATIONS_FR } from '@/lib/nutrition/seed-recipes-fr'

let current: ReturnType<typeof makeNutritionFake>
let authUser: { id: string; email?: string } | null = null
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
    apiLocale: async () => 'fr',
  }
})

import { GET } from './route'

const [a, b] = [SEED_RECIPES[0], SEED_RECIPES[1]]
const req = (qs: string) => new Request(`http://localhost/api/nutrition/translations?${qs}`)

beforeEach(() => {
  authUser = { id: 'u1', email: 'test@example.com' }
  current = makeNutritionFake({
    recipe_translations: [{ ...SEED_TRANSLATIONS_FR[0], recipe_id: a.id, source: 'seed' }],
  })
})

describe('GET /api/nutrition/translations', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await GET(req(`ids=${a.id}`))).status).toBe(401)
  })
  it('400 for missing ids, bad ids and a bad locale', async () => {
    expect((await GET(req(''))).status).toBe(400)
    expect((await GET(req('ids=nope'))).status).toBe(400)
    expect((await GET(req(`ids=${a.id}&locale=fr'--`))).status).toBe(400)
  })
  it('returns the localized text for translated recipes and ready false for the others', async () => {
    const body = await (await GET(req(`ids=${a.id},${b.id}`))).json()
    const byId = Object.fromEntries(body.items.map((i: { id: string }) => [i.id, i]))
    expect(byId[a.id]).toMatchObject({
      ready: true,
      title: SEED_TRANSLATIONS_FR[0].title,
      steps: SEED_TRANSLATIONS_FR[0].steps,
    })
    expect(byId[a.id].ingredients.map((i: { name: string }) => i.name)).toEqual(
      SEED_TRANSLATIONS_FR[0].ingredients.map((i) => i.name)
    )
    expect(byId[b.id]).toEqual({ id: b.id, ready: false })
  })
  it('is ready with the original text when the locale is the base language', async () => {
    const body = await (await GET(req(`ids=${b.id}&locale=en`))).json()
    expect(body.items[0]).toMatchObject({ ready: true, title: b.title })
  })
})
