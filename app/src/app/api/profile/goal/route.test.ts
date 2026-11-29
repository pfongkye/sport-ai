import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'

let current: ReturnType<typeof makeFakeSupabase>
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

import { PATCH } from './route'

const req = (body: unknown, raw = false) =>
  new Request('http://x/api/profile/goal', {
    method: 'PATCH',
    body: raw ? (body as string) : JSON.stringify(body),
  })
const goalOf = (id: string) => current.tables.profiles.find((p) => p.id === id)?.primary_goal

beforeEach(() => {
  authUser = { id: 'u1' }
  current = makeFakeSupabase({
    tables: {
      profiles: [
        { id: 'u1', primary_goal: 'Old' },
        { id: 'u2', primary_goal: 'Other' },
      ],
    },
  })
})

describe('PATCH /api/profile/goal', () => {
  it('401 when signed out', async () => {
    authUser = null
    expect((await PATCH(req({ goal: 'x' }))).status).toBe(401)
    expect(goalOf('u1')).toBe('Old')
  })
  it('400 on invalid JSON, non-string and too long goals', async () => {
    expect((await PATCH(req('{nope', true))).status).toBe(400)
    expect((await PATCH(req({ goal: 5 }))).status).toBe(400)
    expect((await PATCH(req({}))).status).toBe(400)
    expect((await PATCH(req({ goal: 'a'.repeat(301) }))).status).toBe(400)
    expect(goalOf('u1')).toBe('Old')
  })
  it('200 saves the trimmed goal on the caller only, ignoring any id in the body', async () => {
    const res = await PATCH(req({ goal: '  Sub 4h marathon ', id: 'u2', user_id: 'u2' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ goal: 'Sub 4h marathon' })
    expect(goalOf('u1')).toBe('Sub 4h marathon')
    expect(goalOf('u2')).toBe('Other')
  })
  it('an empty string clears the goal', async () => {
    const res = await PATCH(req({ goal: '' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ goal: null })
    expect(goalOf('u1')).toBeNull()
  })
})
