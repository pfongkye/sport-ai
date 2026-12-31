import { describe, it, expect, vi, beforeEach } from 'vitest'

let authUser: { id: string } | null = null
let updates: { payload: Record<string, unknown>; id: unknown }[] = []
let result: { data: { id: string }[] | null; error: { code?: string; message?: string } | null } = {
  data: [{ id: 'u1' }],
  error: null,
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: authUser } }) },
    from: () => ({
      update: (payload: Record<string, unknown>) => ({
        eq: (_c: string, id: unknown) => ({
          select: async () => {
            updates.push({ payload, id })
            return result
          },
        }),
      }),
    }),
  }),
}))
vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return {
    apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }),
  }
})

import { PATCH } from './route'

const patch = (body: unknown, raw = false) =>
  new Request('http://x/api/profile/gender', {
    method: 'PATCH',
    body: raw ? (body as string) : JSON.stringify(body),
  })

beforeEach(() => {
  authUser = { id: 'u1' }
  updates = []
  result = { data: [{ id: 'u1' }], error: null }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('PATCH /api/profile/gender', () => {
  it('401 without a session', async () => {
    authUser = null
    expect((await PATCH(patch({ gender: 'male' }))).status).toBe(401)
  })

  it('400 for invalid JSON, an unknown gender or a bad constant', async () => {
    expect((await PATCH(patch('{', true))).status).toBe(400)
    expect((await PATCH(patch({ gender: 'robot' }))).status).toBe(400)
    expect((await PATCH(patch({ gender: 'other', calcConstant: 'other' }))).status).toBe(400)
    expect((await PATCH(patch({}))).status).toBe(400)
    expect(updates).toEqual([])
  })

  it('saves gender other with a constant for the session user', async () => {
    const res = await PATCH(patch({ gender: 'other', calcConstant: 'female' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ gender: 'other', calcConstant: 'female' })
    expect(updates).toEqual([{ payload: { gender: 'other', calc_constant: 'female' }, id: 'u1' }])
  })

  it('accepts unspecified without a constant and stores null', async () => {
    await PATCH(patch({ gender: 'unspecified' }))
    expect(updates[0].payload).toEqual({ gender: 'unspecified', calc_constant: null })
  })

  it('400 when a constant is sent with female, male or no gender (the DB CHECK would reject it)', async () => {
    expect((await PATCH(patch({ gender: 'female', calcConstant: 'male' }))).status).toBe(400)
    expect((await PATCH(patch({ gender: 'male', calcConstant: 'male' }))).status).toBe(400)
    expect((await PATCH(patch({ gender: null, calcConstant: 'male' }))).status).toBe(400)
    expect(updates).toEqual([])
  })

  it('female or male clears the constant; null clears both', async () => {
    await PATCH(patch({ gender: 'female', calcConstant: null }))
    await PATCH(patch({ gender: null }))
    expect(updates.map((u) => u.payload)).toEqual([
      { gender: 'female', calc_constant: null },
      { gender: null, calc_constant: null },
    ])
  })

  it('ignores a user id in the body (strict schema)', async () => {
    expect((await PATCH(patch({ gender: 'male', id: 'u2' }))).status).toBe(400)
  })

  it('404 when there is no profile row', async () => {
    result = { data: [], error: null }
    expect((await PATCH(patch({ gender: 'male' }))).status).toBe(404)
  })

  it('500 on a database error and logs the code, not the message', async () => {
    result = { data: null, error: { code: '23514', message: 'row (other, 187.37)' } }
    expect((await PATCH(patch({ gender: 'male' }))).status).toBe(500)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('187')
  })
})
