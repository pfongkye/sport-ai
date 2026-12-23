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
  createAdminClient: async () => ({
    storage: {
      from: () => ({
        download: async (path: string) =>
          path === 'missing.png'
            ? { data: null, error: { message: 'nope' } }
            : { data: new Blob([new Uint8Array([137, 80])], { type: 'image/png' }), error: null },
      }),
    },
  }),
}))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return { apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }) }
})

import { GET } from './route'
import { GET as GET_FILE } from './[id]/route'

const [a, b] = [SEED_RECIPES[0].id, SEED_RECIPES[1].id]
const list = (ids: string) => GET(new Request(`http://x/api/nutrition/image?ids=${ids}`))
const file = (id: string) => GET_FILE(new Request('http://x'), { params: Promise.resolve({ id }) })

beforeEach(() => {
  authUser = { id: 'u1', email: 'test@example.com' }
  current = makeNutritionFake()
  current.tables.recipes.find((r) => r.id === a)!.image_path = `${a}.png`
})

describe('GET /api/nutrition/image', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await list(a)).status).toBe(401)
    expect((await file(a)).status).toBe(401)
  })
  it('400 without valid ids', async () => {
    expect((await list('')).status).toBe(400)
    expect((await list('nope')).status).toBe(400)
  })
  it('lists only the recipes whose image is ready', async () => {
    expect(await (await list(`${a},${b}`)).json()).toEqual({ ready: [a] })
  })
})

describe('GET /api/nutrition/image/[id]', () => {
  it('streams the stored image with a cache header', async () => {
    const res = await file(a)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toContain('max-age')
  })
  it('404 for a recipe without an image, a bad id or a missing file', async () => {
    expect((await file(b)).status).toBe(404)
    expect((await file('x')).status).toBe(404)
    current.tables.recipes.find((r) => r.id === b)!.image_path = 'missing.png'
    expect((await file(b)).status).toBe(404)
  })
})
