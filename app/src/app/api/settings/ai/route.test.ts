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
let rpcError: { code?: string; message?: string } | null = null
let updateError: { code?: string; message?: string } | null = null
/** Migration 034 not applied: a write that names ai_model_chosen fails like Postgres would. */
let chosenColumnMissing = false
let noRow = false
let keyCheck: 'valid' | 'rejected' | 'unavailable' = 'valid'
const verifyCalls: string[] = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: authUser } }) } }),
  createAdminClient: async () => ({
    rpc: async (fn: string, args: { key_text?: string }) =>
      fn === 'encrypt_api_key'
        ? rpcError
          ? { data: null, error: rpcError }
          : { data: `enc(${args.key_text})`, error: null }
        : { data: null, error: null },
    from: () => ({
      update: (u: Record<string, unknown>) => {
        updates.push(u)
        if (!updateError && !noRow && !(chosenColumnMissing && 'ai_model_chosen' in u)) row = { ...row, ...u } as typeof row
        const q = {
          eq: (c: string, v: string) => (eqCalls.push([c, v]), q),
          select: () => q,
          maybeSingle: async () =>
            chosenColumnMissing && 'ai_model_chosen' in u
              ? { data: null, error: { code: '42703', message: 'column ai_model_chosen does not exist' } }
              : { data: noRow ? null : row, error: updateError },
          then: (r: (v: unknown) => void) =>
            r({ error: chosenColumnMissing && 'ai_model_chosen' in u ? { code: '42703' } : updateError }),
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
vi.mock('@/lib/ai/verify-openrouter-key', () => ({
  verifyOpenRouterKey: async (k: string) => (verifyCalls.push(k), keyCheck),
}))
vi.mock('@/lib/i18n/api-error', () => ({
  apiError: async (key: string, status: number, extra?: Record<string, unknown>) =>
    Response.json({ error: key, ...extra }, { status }),
}))

import { GET, PUT, DELETE } from './route'

const put = (body: unknown) =>
  PUT(new Request('http://x/api/settings/ai', { method: 'PUT', body: JSON.stringify(body) }))

beforeEach(() => {
  authUser = { id: 'u1' }
  row = { ai_provider: 'openai', ai_model: 'gpt-4o', ai_api_key_enc: null }
  updates.length = 0
  eqCalls.length = 0
  rpcError = null
  updateError = null
  chosenColumnMissing = false
  noRow = false
  keyCheck = 'valid'
  verifyCalls.length = 0
  vi.restoreAllMocks()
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
    expect(JSON.parse(text)).toEqual({
      provider: 'openrouter',
      model: 'openai/gpt-4o-mini',
      hasKey: true,
      keyHint: '1234',
      verified: true,
    })
    expect(text).not.toContain(SECRET)
    expect(text).not.toContain('enc(')
    expect(updates[0].ai_api_key_enc).toBe(`enc(${SECRET})`)
    expect(eqCalls).toEqual([['user_id', 'u1']])
    const get = await (await GET()).text()
    expect(get).not.toContain(SECRET)
    expect(get).not.toContain('enc(')
    expect(JSON.parse(get)).toMatchObject({ hasKey: true, keyHint: '1234' })
  })

  it('returns a previously saved older model id unchanged', async () => {
    row = { ai_provider: 'openrouter', ai_model: 'openai/gpt-4o-mini', ai_api_key_enc: `enc(${SECRET})` }
    expect(JSON.parse(await (await GET()).text())).toMatchObject({ provider: 'openrouter', model: 'openai/gpt-4o-mini' })
    expect(row.ai_model).toBe('openai/gpt-4o-mini')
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

  it('clears the per-role overrides when the provider changes, keeps them otherwise', async () => {
    row = { ai_provider: 'openai', ai_model: 'gpt-4o', ai_api_key_enc: null }
    await put({ provider: 'openrouter', model: 'openai/gpt-4o-mini' })
    expect(updates[0]).toMatchObject({ ai_provider: 'openrouter', ai_model_coach: null, ai_model_meal: null })
    updates.length = 0
    await put({ provider: 'openrouter', model: 'openai/gpt-5-mini' })
    expect(updates[0]).not.toHaveProperty('ai_model_coach')
  })

  it('DELETE removes the key and resets to the default', async () => {
    row = { ai_provider: 'openrouter', ai_model: 'a/b', ai_api_key_enc: `enc(${SECRET})` }
    const res = await DELETE()
    expect(updates[0]).toEqual({
      ai_api_key_enc: null,
      ai_provider: 'openai',
      ai_model: 'gpt-4o',
      ai_model_coach: null,
      ai_model_analyst: null,
      ai_model_nutrition: null,
      ai_model_meal: null,
      ai_model_habits: null,
      ai_model_chosen: false,
    })
    expect(await res.json()).toEqual({ provider: 'openai', model: 'gpt-4o', hasKey: false, keyHint: null })
  })

  it('PUT records the athlete choice even when the model is the built-in default', async () => {
    const res = await put({ provider: 'openai', model: 'gpt-4o' })
    expect(res.status).toBe(200)
    expect(updates[0]).toMatchObject({ ai_provider: 'openai', ai_model: 'gpt-4o', ai_model_chosen: true })
  })

  it('PUT and DELETE still work when migration 034 is missing, without the flag', async () => {
    chosenColumnMissing = true
    expect((await put({ provider: 'openai', model: 'gpt-4o' })).status).toBe(200)
    expect(updates).toHaveLength(2)
    expect(updates[0]).toHaveProperty('ai_model_chosen', true)
    expect(updates[1]).not.toHaveProperty('ai_model_chosen')
    updates.length = 0
    expect((await DELETE()).status).toBe(200)
    expect(updates).toHaveLength(2)
    expect(updates[1]).not.toHaveProperty('ai_model_chosen')
  })

  it('returns a machine code for invalid input', async () => {
    expect(await (await put({ provider: 'x' })).json()).toEqual({ error: 'api.aiInvalidProvider', code: 'invalid_provider' })
    expect((await (await put({ provider: 'openai', model: 'bad model' })).json()).code).toBe('invalid_model')
    expect((await (await put({ provider: 'openai', apiKey: 'bad key here' })).json()).code).toBe('invalid_key')
  })

  it('accepts a real-looking OpenRouter key', async () => {
    const key = 'sk-or-v1-' + 'a1b2c3d4'.repeat(8)
    expect(key).toHaveLength(73)
    expect((await put({ provider: 'openrouter', apiKey: key })).status).toBe(200)
  })

  describe('OpenRouter key check', () => {
    it('blocks a rejected key and writes nothing', async () => {
      keyCheck = 'rejected'
      const res = await put({ provider: 'openrouter', apiKey: SECRET })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'api.aiKeyRejected', code: 'key_rejected' })
      expect(updates).toHaveLength(0)
    })

    it('saves with verified:false when OpenRouter is unreachable', async () => {
      keyCheck = 'unavailable'
      const res = await put({ provider: 'openrouter', apiKey: SECRET })
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ hasKey: true, verified: false })
      expect(updates).toHaveLength(1)
    })

    it('only checks openrouter keys that are newly supplied', async () => {
      await put({ provider: 'anthropic', apiKey: 'sk-ant-newkey-5678' })
      row = { ai_provider: 'openrouter', ai_model: 'a/b', ai_api_key_enc: `enc(${SECRET})` }
      const res = await put({ provider: 'openrouter', model: 'a/c' })
      expect(verifyCalls).toEqual([])
      expect((await res.json()).verified).toBeNull()
    })
  })

  describe('failure classes', () => {
    it.each([
      ['23514', 'db_migration_missing', 'api.aiMigrationMissing', 500],
      ['42501', 'db_permission', 'api.aiDbPermission', 500],
      ['42703', 'db_schema', 'api.aiDbSchema', 500],
      ['PGRST204', 'db_schema', 'api.aiDbSchema', 500],
      ['XX000', 'db_error', 'api.aiSaveFailed', 500],
    ])('update error %s', async (pg, code, key, status) => {
      updateError = { code: pg, message: `boom user_settings_ai_provider_check ${SECRET}` }
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const res = await put({ provider: 'openrouter', apiKey: SECRET })
      const text = await res.text()
      expect(res.status).toBe(status)
      expect(JSON.parse(text)).toEqual({ error: key, code })
      expect(text).not.toContain(SECRET)
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET)
      expect(JSON.stringify(spy.mock.calls)).toContain(pg)
    })

    it('keeps a key echoed in the DB error out of logs and the response', async () => {
      rpcError = { code: 'XX000', message: `bad argument ${SECRET}` }
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const res = await put({ provider: 'openrouter', apiKey: SECRET })
      expect(await res.text()).not.toContain(SECRET)
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET)
      expect(JSON.stringify(spy.mock.calls)).toContain('[redacted]')
    })

    it('encryption unavailable', async () => {
      rpcError = { code: 'P0001', message: 'app.encryption_key not set' }
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const res = await put({ provider: 'openrouter', apiKey: SECRET })
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'api.aiEncryptFailed', code: 'encryption_unavailable' })
      expect(JSON.stringify(spy.mock.calls)).toContain('app.encryption_key not set')
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET)
      expect(updates).toHaveLength(0)
    })

    it('encryption failed for other errors', async () => {
      rpcError = { code: 'XX000', message: 'weird' }
      vi.spyOn(console, 'error').mockImplementation(() => {})
      expect((await (await put({ provider: 'openrouter', apiKey: SECRET })).json()).code).toBe('encryption_failed')
    })

    it('missing settings row returns 404', async () => {
      noRow = true
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const res = await put({ provider: 'openrouter', apiKey: SECRET })
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'api.aiSettingsRowMissing', code: 'settings_row_missing' })
    })

    it('DELETE classifies failures', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      updateError = { code: '42501', message: 'denied' }
      let res = await DELETE()
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'api.aiDbPermission', code: 'db_permission' })
      updateError = null
      noRow = true
      res = await DELETE()
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ provider: 'openai', hasKey: false })
    })
  })
})
