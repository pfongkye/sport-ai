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
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return { apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }) }
})

import { POST, DELETE } from './route'

const id = SEED_RECIPES[0].id
const req = (method: string, body: unknown, raw = false) =>
  new Request('http://x/api/nutrition/like', { method, body: raw ? (body as string) : JSON.stringify(body) })
const mine = () => current.tables.recipe_likes.filter((l) => l.user_id === 'u1')

beforeEach(() => {
  authUser = { id: 'u1', email: 'test@example.com' }
  current = makeNutritionFake({ recipe_likes: [{ user_id: 'u2', recipe_id: id }] })
})

describe('/api/nutrition/like', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await POST(req('POST', { recipeId: id }))).status).toBe(401)
    expect((await DELETE(req('DELETE', { recipeId: id }))).status).toBe(401)
  })
  it('400 on bad JSON or non-uuid id', async () => {
    expect((await POST(req('POST', '{no', true))).status).toBe(400)
    expect((await POST(req('POST', { recipeId: 'x' }))).status).toBe(400)
    expect((await POST(req('POST', {}))).status).toBe(400)
  })
  it('404 for an unknown recipe', async () => {
    expect((await POST(req('POST', { recipeId: '00000000-0000-4000-8000-000000000000' }))).status).toBe(404)
  })
  it('likes idempotently using the session user', async () => {
    expect(await (await POST(req('POST', { recipeId: id }))).json()).toEqual({ recipeId: id, liked: true })
    await POST(req('POST', { recipeId: id }))
    expect(mine()).toHaveLength(1)
  })
  it('unlike is idempotent and never touches other users', async () => {
    await POST(req('POST', { recipeId: id }))
    expect(await (await DELETE(req('DELETE', { recipeId: id }))).json()).toEqual({ recipeId: id, liked: false })
    expect((await DELETE(req('DELETE', { recipeId: id }))).status).toBe(200)
    expect(mine()).toHaveLength(0)
    expect(current.tables.recipe_likes).toHaveLength(1)
  })
})
