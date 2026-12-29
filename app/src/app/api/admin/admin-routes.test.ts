import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextResponse } from 'next/server'

let user: { id: string; email: string } | null = null
const upserts: { table: string; row: Record<string, unknown> }[] = []
const deletes: { table: string; filters: Record<string, string> }[] = []
let dbError: { code: string } | null = null

vi.mock('@/lib/supabase/server', () => {
  const admin = {
    rpc: async (_fn: string, { key_text }: { key_text: string }) => ({ data: `enc:${key_text}`, error: null }),
    from: (table: string) => ({
      select: () => Object.assign(Promise.resolve({ data: [], error: null }), { order: async () => ({ data: [], error: null }), eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      upsert: async (row: Record<string, unknown>) => (upserts.push({ table, row }), { error: dbError }),
      delete: () => {
        const filters: Record<string, string> = {}
        const chain = {
          eq: (c: string, v: string) => ((filters[c] = v), chain),
          then: (res: (v: { error: unknown }) => void) => (deletes.push({ table, filters }), res({ error: dbError })),
        }
        return chain
      },
    }),
  }
  return {
    createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
    createAdminClient: async () => admin,
  }
})
vi.mock('@/lib/i18n/api-error', () => ({
  apiError: async (key: string, status: number, extra?: object) => NextResponse.json({ error: key, ...extra }, { status }),
}))
vi.mock('@/lib/ai/verify-openrouter-key', () => ({ verifyOpenRouterKey: async () => 'valid' }))

import { PUT as putFeature } from './features/route'
import { PUT as putModels } from './models/route'
import { PUT as putLimit } from './limits/route'
import { PUT as putAllowed } from './allowed-emails/route'
import { PUT as putKey, DELETE as deleteKey, GET as getKeys } from './keys/route'

const json = (method: string, body: unknown, url = 'http://x/api/admin') =>
  new Request(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

beforeEach(() => {
  user = { id: 'u1', email: 'boss@x.com' }
  upserts.length = 0
  deletes.length = 0
  dbError = null
  vi.stubEnv('ADMIN_EMAILS', 'Boss@x.com')
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('admin guard', () => {
  it('answers 401 without a session on every handler', async () => {
    user = null
    expect((await putFeature(json('PUT', {}))).status).toBe(401)
    expect((await putKey(json('PUT', {}))).status).toBe(401)
    expect((await getKeys()).status).toBe(401)
    expect((await deleteKey(new Request('http://x/api/admin/keys?provider=openai', { method: 'DELETE' }))).status).toBe(401)
  })
  it('answers 404 for a signed-in non-admin and writes nothing', async () => {
    user = { id: 'u2', email: 'athlete@x.com' }
    expect((await putFeature(json('PUT', { email: 'a@x.com', feature: 'nutrition', enabled: true }))).status).toBe(404)
    expect((await putKey(json('PUT', { provider: 'openai', apiKey: 'sk-12345678' }))).status).toBe(404)
    expect((await getKeys()).status).toBe(404)
    expect(upserts).toEqual([])
    expect(deletes).toEqual([])
  })
  it('answers 404 for everyone when ADMIN_EMAILS is unset', async () => {
    vi.stubEnv('ADMIN_EMAILS', '')
    expect((await getKeys()).status).toBe(404)
  })
})

describe('PUT /api/admin/features', () => {
  it('grants a module', async () => {
    const res = await putFeature(json('PUT', { email: ' New@X.com ', feature: 'nutrition', enabled: true }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ email: 'new@x.com', feature: 'nutrition', granted: true })
    expect(upserts).toEqual([{ table: 'feature_access', row: { email: 'new@x.com', feature: 'nutrition', granted_by: 'boss@x.com' } }])
  })
  it('revokes a module', async () => {
    const res = await putFeature(json('PUT', { email: 'a@x.com', feature: 'routes', enabled: false }))
    expect(await res.json()).toMatchObject({ granted: false })
    expect(deletes).toEqual([{ table: 'feature_access', filters: { email: 'a@x.com', feature: 'routes' } }])
  })
  it('rejects an unknown module or a bad email with 400', async () => {
    expect((await putFeature(json('PUT', { email: 'a@x.com', feature: 'billing', enabled: true }))).status).toBe(400)
    expect((await putFeature(json('PUT', { email: 'nope', feature: 'routes', enabled: true }))).status).toBe(400)
    expect(upserts).toEqual([])
  })
  it('answers a migration message when the table is missing', async () => {
    dbError = { code: '42P01' }
    const res = await putFeature(json('PUT', { email: 'a@x.com', feature: 'routes', enabled: true }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('api.adminMigrationMissing')
  })
})

describe('/api/admin/keys', () => {
  it('stores the key encrypted and never echoes it', async () => {
    const res = await putKey(json('PUT', { provider: 'openai', apiKey: 'sk-secret-12345678' }))
    expect(res.status).toBe(200)
    expect(upserts).toHaveLength(1)
    expect(upserts[0].table).toBe('global_ai_keys')
    expect(upserts[0].row).toMatchObject({ provider: 'openai', api_key_enc: 'enc:sk-secret-12345678', updated_by: 'boss@x.com' })
    expect(JSON.stringify(await res.json())).not.toContain('sk-secret')
  })
  it('rejects a bad provider and a bad key with 400', async () => {
    expect((await putKey(json('PUT', { provider: 'cohere', apiKey: 'sk-12345678' }))).status).toBe(400)
    expect((await putKey(json('PUT', { provider: 'openai', apiKey: 'x' }))).status).toBe(400)
    expect(upserts).toEqual([])
  })
  it('removes a key by provider', async () => {
    const res = await deleteKey(new Request('http://x/api/admin/keys?provider=anthropic', { method: 'DELETE' }))
    expect(res.status).toBe(200)
    expect(deletes).toEqual([{ table: 'global_ai_keys', filters: { provider: 'anthropic' } }])
    expect((await deleteKey(new Request('http://x/api/admin/keys?provider=nope', { method: 'DELETE' }))).status).toBe(400)
  })
  it('does not log the key when saving fails', async () => {
    dbError = { code: '23505' }
    const res = await putKey(json('PUT', { provider: 'openai', apiKey: 'sk-secret-12345678' }))
    expect(res.status).toBe(500)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('sk-secret')
  })
})

describe('PUT /api/admin/allowed-emails', () => {
  it('is admin only', async () => {
    user = { id: 'u2', email: 'athlete@x.com' }
    expect((await putAllowed(json('PUT', { email: 'a@x.com', allowed: true }))).status).toBe(404)
    expect(upserts).toEqual([])
  })
  it('adds a lowercase email and removes one', async () => {
    const on = await putAllowed(json('PUT', { email: ' New@X.com ', allowed: true }))
    expect(on.status).toBe(200)
    expect(upserts).toEqual([{ table: 'allowed_emails', row: { email: 'new@x.com', added_by: 'boss@x.com' } }])
    await putAllowed(json('PUT', { email: 'old@x.com', allowed: false }))
    expect(deletes).toEqual([{ table: 'allowed_emails', filters: { email: 'old@x.com' } }])
  })
  it('rejects a bad body with 400', async () => {
    expect((await putAllowed(json('PUT', { email: 'nope', allowed: true }))).status).toBe(400)
    expect((await putAllowed(json('PUT', { email: 'a@x.com', allowed: 'yes' }))).status).toBe(400)
  })
})

describe('PUT /api/admin/limits', () => {
  const uid = '3f8c0a1e-5b7d-4c2a-9e11-0a1b2c3d4e5f'
  it('is admin only', async () => {
    user = { id: 'u2', email: 'athlete@x.com' }
    expect((await putLimit(json('PUT', { scope: 'global', cap: 5 }))).status).toBe(404)
    expect(upserts).toEqual([])
  })
  it('saves the global limit in app_settings', async () => {
    const res = await putLimit(json('PUT', { scope: 'global', cap: 40 }))
    expect(res.status).toBe(200)
    expect(upserts[0].table).toBe('app_settings')
    expect(upserts[0].row).toMatchObject({ key: 'ai_daily_cap', value: { cap: 40 }, updated_by: 'boss@x.com' })
  })
  it('saves an athlete limit and clears it with null', async () => {
    await putLimit(json('PUT', { scope: 'user', userId: uid, cap: 0 }))
    expect(upserts[0]).toMatchObject({ table: 'ai_user_limits', row: { user_id: uid, daily_cap: 0 } })
    await putLimit(json('PUT', { scope: 'user', userId: uid, cap: null }))
    expect(deletes).toEqual([{ table: 'ai_user_limits', filters: { user_id: uid } }])
  })
  it('rejects a bad body with 400', async () => {
    expect((await putLimit(json('PUT', { scope: 'global', cap: -3 }))).status).toBe(400)
    expect((await putLimit(json('PUT', { scope: 'user', userId: 'x', cap: 3 }))).status).toBe(400)
  })
})

describe('PUT /api/admin/models', () => {
  it('is admin only', async () => {
    user = { id: 'u2', email: 'athlete@x.com' }
    expect((await putModels(json('PUT', { provider: 'openai', models: { default: 'gpt-x' } }))).status).toBe(404)
    expect(upserts).toEqual([])
  })
  it('replaces the defaults of one provider in app_settings', async () => {
    const res = await putModels(json('PUT', { provider: 'openai', models: { default: ' gpt-x ', coach: 'gpt-c', meal: '' } }))
    expect(res.status).toBe(200)
    expect(upserts[0]).toMatchObject({ table: 'app_settings', row: { key: 'ai_default_models', value: { openai: { default: 'gpt-x', coach: 'gpt-c' } }, updated_by: 'boss@x.com' } })
    expect(await res.json()).toEqual({ defaults: { openai: { default: 'gpt-x', coach: 'gpt-c' } } })
  })
  it('rejects a bad provider or model id with 400', async () => {
    expect((await putModels(json('PUT', { provider: 'cohere', models: {} }))).status).toBe(400)
    expect((await putModels(json('PUT', { provider: 'openai', models: { coach: 'bad id' } }))).status).toBe(400)
    expect(upserts).toEqual([])
  })
})
