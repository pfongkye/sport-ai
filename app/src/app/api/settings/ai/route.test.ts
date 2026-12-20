import { describe, it, expect, vi, beforeEach } from 'vitest'

const SECRET = 'sk-or-v1-supersecretvalue1234'
let authUser: { id: string } | null = { id: 'u1' }
let row: { ai_provider: string; ai_model: string; ai_api_key_enc: string | null } = {
  ai_provider: 'openai',
  ai_model: 'gpt-4o',
  ai_api_key_enc: null,
}
const updates: Record<string, unknown>[] = []
const eqCalls: [string, string][] = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: authUser } }) } }),
  createAdminClient: async () => ({
    rpc: async (fn: string, args: { key_text?: string }) =>
      fn === 'encrypt_api_key' ? { data: `enc(${args.key_text})`, error: null } : { data: null, error: null },
    from: () => ({
      update: (u: Record<string, unknown>) => {
        updates.push(u)
        row = { ...row, ...u } as typeof row
        const q = {
          eq: (c: string, v: string) => (eqCalls.push([c, v]), q),
          select: () => q,
          maybeSingle: async () => ({ data: row, error: null }),
          then: (r: (v: unknown) => void) => r({ error: null }),
        }
        return q
      },
    }),
  }),
}))
vi.mock('@/lib/ai/provider', async () => {
  const models = await import('@/lib/ai/models')
  return {
    DEFAULT_MODELS: models.DEFAULT_MODELS,
    resolveUserAISettings: async () => ({
      settings: row,
      userApiKey: row.ai_api_key_enc ? row.ai_api_key_enc.replace(/^enc\((.*)\)$/, '$1') : null,
    }),
  }
})
vi.mock('@/lib/i18n/api-error', () => ({
  apiError: async (key: string, status: number) => Response.json({ error: key }, { status }),
}))

import { GET, PUT, DELETE } from './route'

const put = (body: unknown) =>
  PUT(new Request('http://x/api/settings/ai', { method: 'PUT', body: JSON.stringify(body) }))

beforeEach(() => {
  authUser = { id: 'u1' }
  row = { ai_provider: 'openai', ai_model: 'gpt-4o', ai_api_key_enc: null }
  updates.length = 0
  eqCalls.length = 0
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

describe('/api/settings/ai', () => {
  it('requires auth', async () => {
    authUser = null
    expect((await GET()).status).toBe(401)
    expect((await put({ provider: 'openai' })).status).toBe(401)
    expect((await DELETE()).status).toBe(401)
  })

  it('saves an encrypted key and never returns it', async () => {
    const res = await put({ provider: 'openrouter', model: 'openai/gpt-4o-mini', apiKey: SECRET })
    const text = await res.text()
    expect(res.status).toBe(200)
    expect(JSON.parse(text)).toEqual({ provider: 'openrouter', model: 'openai/gpt-4o-mini', hasKey: true, keyHint: '1234' })
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain('enc(')
    expect(updates[0].ai_api_key_enc).toBe(`enc(${SECRET})`)
    expect(eqCalls).toEqual([['user_id', 'u1']])
    const get = await (await GET()).text()
    expect(get).not.toContain(SECRET)
    expect(get).not.toContain('enc(')
    expect(JSON.parse(get)).toMatchObject({ hasKey: true, keyHint: '1234' })
  })

  it('keeps the saved key when none is sent and the provider is unchanged', async () => {
    row = { ai_provider: 'openrouter', ai_model: 'a/b', ai_api_key_enc: `enc(${SECRET})` }
    const res = await put({ provider: 'openrouter', model: 'openai/gpt-4o' })
    expect(updates[0]).not.toHaveProperty('ai_api_key_enc')
    expect(await res.json()).toMatchObject({ hasKey: true, keyHint: '1234', model: 'openai/gpt-4o' })
  })

  it('refuses a provider switch without a new key when a key is saved, and writes nothing', async () => {
    row = { ai_provider: 'openrouter', ai_model: 'a/b', ai_api_key_enc: `enc(${SECRET})` }
    const res = await put({ provider: 'anthropic', model: 'claude-3-5-sonnet-20241022' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'api.aiKeyRequiredOnSwitch' })
    expect(updates).toHaveLength(0)
    expect(row).toEqual({ ai_provider: 'openrouter', ai_model: 'a/b', ai_api_key_enc: `enc(${SECRET})` })
  })

  it('switches provider when a new key is sent', async () => {
    row = { ai_provider: 'openrouter', ai_model: 'a/b', ai_api_key_enc: `enc(${SECRET})` }
    const res = await put({ provider: 'anthropic', model: 'claude-3-5-sonnet-20241022', apiKey: 'sk-ant-newkey-5678' })
    expect(res.status).toBe(200)
    expect(updates[0].ai_api_key_enc).toBe('enc(sk-ant-newkey-5678)')
    expect(await res.json()).toMatchObject({ provider: 'anthropic', hasKey: true, keyHint: '5678' })
  })

  it('switches provider when no key is saved (the system key of that provider is used)', async () => {
    const res = await put({ provider: 'anthropic', model: 'claude-3-5-sonnet-20241022' })
    expect(res.status).toBe(200)
    expect(updates[0]).not.toHaveProperty('ai_api_key_enc')
    expect(await res.json()).toMatchObject({ provider: 'anthropic', hasKey: false, keyHint: null })
  })

  it('rejects invalid input without writing', async () => {
    expect((await put({ provider: 'x' })).status).toBe(400)
    expect((await put({ provider: 'openai', apiKey: 'bad key here' })).status).toBe(400)
    expect(updates).toHaveLength(0)
  })

  it('DELETE removes the key and resets to the default', async () => {
    row = { ai_provider: 'openrouter', ai_model: 'a/b', ai_api_key_enc: `enc(${SECRET})` }
    const res = await DELETE()
    expect(updates[0]).toEqual({ ai_api_key_enc: null, ai_provider: 'openai', ai_model: 'gpt-4o' })
    expect(await res.json()).toEqual({ provider: 'openai', model: 'gpt-4o', hasKey: false, keyHint: null })
  })
})
