import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextResponse } from 'next/server'

let user: { id: string; email: string } | null = null
let target: { id: string; email: string } | null = null
let updateError: { status?: number; code?: string } | null = null
let settingsError: { code: string } | null = null
const bans: { id: string; attrs: Record<string, unknown> }[] = []
const resets: { table: string; row: Record<string, unknown>; filter: Record<string, string> }[] = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
  createAdminClient: async () => ({
    auth: {
      admin: {
        getUserById: async () => (target ? { data: { user: target }, error: null } : { data: { user: null }, error: { status: 404 } }),
        updateUserById: async (id: string, attrs: Record<string, unknown>) => (bans.push({ id, attrs }), { data: {}, error: updateError }),
      },
    },
    from: (table: string) => ({
      update: (row: Record<string, unknown>) => {
        const filter: Record<string, string> = {}
        const chain = {
          eq: (c: string, v: string) => ((filter[c] = v), chain),
          select: () => chain,
          maybeSingle: async () => (resets.push({ table, row, filter }), { data: null, error: settingsError }),
        }
        return chain
      },
    }),
  }),
}))
vi.mock('@/lib/i18n/api-error', () => ({
  apiError: async (key: string, status: number, extra?: object) => NextResponse.json({ error: key, ...extra }, { status }),
}))

import { POST } from './athletes/route'

const ID = '3f8c0a1e-5b7d-4c2a-9e11-0a1b2c3d4e5f'
const post = (body: unknown) =>
  POST(new Request('http://x/api/admin/athletes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))

beforeEach(() => {
  user = { id: 'u1', email: 'boss@x.com' }
  target = { id: ID, email: 'athlete@x.com' }
  updateError = null
  settingsError = null
  bans.length = 0
  resets.length = 0
  vi.stubEnv('ADMIN_EMAILS', 'boss@x.com')
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/admin/athletes', () => {
  it('401 without a session, 404 for a non-admin, nothing written', async () => {
    user = null
    expect((await post({ userId: ID, action: 'disable' })).status).toBe(401)
    user = { id: 'u2', email: 'athlete@x.com' }
    expect((await post({ userId: ID, action: 'disable' })).status).toBe(404)
    expect(bans).toEqual([])
    expect(resets).toEqual([])
  })

  it('disables an account with a long ban and enables it with none', async () => {
    const off = await post({ userId: ID, action: 'disable' })
    expect(off.status).toBe(200)
    expect(await off.json()).toMatchObject({ disabled: true })
    expect(bans[0]).toEqual({ id: ID, attrs: { ban_duration: '876000h' } })
    const on = await post({ userId: ID, action: 'enable' })
    expect(await on.json()).toMatchObject({ disabled: false })
    expect(bans[1]).toEqual({ id: ID, attrs: { ban_duration: 'none' } })
  })

  it('refuses to disable an admin account but lets one be enabled or reset', async () => {
    target = { id: ID, email: 'Boss@x.com' }
    const res = await post({ userId: ID, action: 'disable' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('api.adminCannotDisableAdmin')
    expect(bans).toEqual([])
    expect((await post({ userId: ID, action: 'enable' })).status).toBe(200)
  })

  it('resets the AI settings: key, provider, model and every role override', async () => {
    const res = await post({ userId: ID, action: 'reset_ai' })
    expect(res.status).toBe(200)
    expect(resets).toHaveLength(1)
    expect(resets[0].table).toBe('user_settings')
    expect(resets[0].filter).toEqual({ user_id: ID })
    expect(resets[0].row).toMatchObject({
      ai_api_key_enc: null,
      ai_provider: 'openai',
      ai_model_coach: null,
      ai_model_analyst: null,
      ai_model_nutrition: null,
      ai_model_meal: null,
      ai_model_habits: null,
      ai_model_chosen: false,
    })
    expect(bans).toEqual([])
  })

  it('404 for an unknown athlete, 400 for a bad body', async () => {
    target = null
    expect((await post({ userId: ID, action: 'disable' })).status).toBe(404)
    expect((await post({ userId: 'nope', action: 'disable' })).status).toBe(400)
    expect((await post({ userId: ID, action: 'delete' })).status).toBe(400)
  })

  it('answers 500 without leaking details when the auth update fails', async () => {
    updateError = { status: 500, code: 'unexpected_failure' }
    const res = await post({ userId: ID, action: 'disable' })
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.adminAthleteFailed')
  })

  it('answers a database error for the reset', async () => {
    settingsError = { code: '42703' }
    expect((await post({ userId: ID, action: 'reset_ai' })).status).toBe(500)
  })
})
