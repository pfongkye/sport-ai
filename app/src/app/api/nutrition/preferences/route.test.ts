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
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return { apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }) }
})

import { GET, PUT } from './route'

const put = (body: unknown, raw = false) =>
  new Request('http://x/api/nutrition/preferences', { method: 'PUT', body: raw ? (body as string) : JSON.stringify(body) })

beforeEach(() => {
  authUser = { id: 'u1', email: 'test@example.com' }
  current = makeNutritionFake({
    user_nutrition_preferences: [{ user_id: 'u2', diet: 'vegan', allergies: [], dislikes: [], cuisines: [] }],
  })
})

describe('/api/nutrition/preferences', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await GET()).status).toBe(401)
    expect((await PUT(put({ diet: 'vegan' }))).status).toBe(401)
  })
  it('GET returns defaults when unset and ignores other users', async () => {
    const body = await (await GET()).json()
    expect(body.preferences.diet).toBe('omnivore')
  })
  it('PUT 400 on invalid payloads', async () => {
    expect((await PUT(put('{no', true))).status).toBe(400)
    expect((await PUT(put({ diet: 'x' }))).status).toBe(400)
    expect((await PUT(put({ diet: 'vegan', allergies: ['lava'] }))).status).toBe(400)
  })
  it('PUT saves for the session user only', async () => {
    const res = await PUT(put({ diet: 'vegetarian', allergies: ['nuts'], dislikes: ['olives'], cuisines: [] }))
    expect(res.status).toBe(200)
    const rows = current.tables.user_nutrition_preferences
    expect(rows.find((r) => r.user_id === 'u1')).toMatchObject({ diet: 'vegetarian', allergies: ['nuts'] })
    expect(rows.find((r) => r.user_id === 'u2')?.diet).toBe('vegan')
    expect((await (await GET()).json()).preferences.allergies).toEqual(['nuts'])
  })
})
