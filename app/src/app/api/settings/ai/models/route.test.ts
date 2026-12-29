import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let authUser: { id: string; email?: string } | null = { id: 'u1', email: 'test@example.com' }
let row: Record<string, unknown> = { ai_provider: 'openrouter', ai_model: 'x/y', ai_model_meal: 'google/gemini-3.5-flash-lite' }
const updates: Record<string, unknown>[] = []
let noRow = false
let updateError: { code?: string; message?: string } | null = null
/** Migration 034 not applied: a write that names ai_model_chosen fails like Postgres would. */
let chosenColumnMissing = false

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: authUser } }) } }),
  createAdminClient: async () => ({
    from: () => ({
      update: (u: Record<string, unknown>) => {
        updates.push(u)
        const q = {
          eq: () => q,
          select: () => q,
          maybeSingle: async () =>
            chosenColumnMissing && 'ai_model_chosen' in u
              ? { data: null, error: { code: '42703', message: 'column ai_model_chosen does not exist' } }
              : { data: noRow ? null : { ...u }, error: updateError },
        }
        return q
      },
    }),
  }),
}))
vi.mock('@/lib/ai/provider', () => ({ resolveUserAISettings: async () => ({ settings: row, userApiKey: null }) }))
vi.mock('@/lib/i18n/api-error', () => ({
  apiError: async (key: string, status: number, extra?: Record<string, unknown>) =>
    Response.json({ error: key, ...extra }, { status }),
}))

import { GET, PUT } from './route'

const put = (body: unknown) => PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify(body) }))

beforeEach(() => {
  authUser = { id: 'u1', email: 'test@example.com' }
  row = { ai_provider: 'openrouter', ai_model: 'x/y', ai_model_meal: 'google/gemini-3.5-flash-lite' }
  updates.length = 0
  noRow = false
  updateError = null
  chosenColumnMissing = false
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('/api/settings/ai/models', () => {
  it('requires auth', async () => {
    authUser = null
    expect((await GET()).status).toBe(401)
    expect((await put({})).status).toBe(401)
  })

  it('GET returns the five roles, null when unset', async () => {
    expect(await (await GET()).json()).toEqual({
      models: { coach: null, analyst: null, nutrition: null, meal: 'google/gemini-3.5-flash-lite', habits: null },
    })
  })

  it('PUT writes every role column, empty becomes NULL', async () => {
    const res = await put({ coach: 'openai/gpt-5-mini', analyst: '', meal: 'anthropic/claude-haiku-4.5' })
    expect(res.status).toBe(200)
    expect(updates[0]).toEqual({
      ai_model_coach: 'openai/gpt-5-mini',
      ai_model_analyst: null,
      ai_model_nutrition: null,
      ai_model_meal: 'anthropic/claude-haiku-4.5',
      ai_model_habits: null,
      ai_model_chosen: true,
    })
    expect((await res.json()).models.meal).toBe('anthropic/claude-haiku-4.5')
  })

  it('PUT records the athlete choice when a role gets a model, even the default one', async () => {
    await put({ coach: 'gpt-4o' })
    expect(updates[0]).toMatchObject({ ai_model_coach: 'gpt-4o', ai_model_chosen: true })
  })

  it('PUT with only empty fields is not a choice: the flag is left alone', async () => {
    await put({ coach: '', analyst: null })
    expect(updates[0]).not.toHaveProperty('ai_model_chosen')
  })

  it('PUT still saves when migration 034 is missing, without the flag', async () => {
    chosenColumnMissing = true
    const res = await put({ coach: 'gpt-4o' })
    expect(res.status).toBe(200)
    expect(updates).toHaveLength(2)
    expect(updates[1]).not.toHaveProperty('ai_model_chosen')
    expect(updates[1]).toMatchObject({ ai_model_coach: 'gpt-4o' })
  })

  it('PUT rejects an invalid id without writing, and a vendor/model id on a non-OpenRouter provider', async () => {
    const bad = await put({ coach: 'bad id' })
    expect(bad.status).toBe(400)
    expect(await bad.json()).toMatchObject({ code: 'invalid_model', role: 'coach' })
    row = { ...row, ai_provider: 'openai' }
    expect((await put({ meal: 'openai/gpt-5-mini' })).status).toBe(400)
    expect(updates).toHaveLength(0)
  })

  it('PUT reports a missing row and a missing migration safely', async () => {
    noRow = true
    expect((await put({})).status).toBe(404)
    noRow = false
    updateError = { code: '42703', message: 'column ai_model_coach does not exist' }
    const res = await put({})
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ code: 'db_schema' })
  })

  describe('without the nutrition feature', () => {
    beforeEach(() => {
      vi.stubEnv('TEST_FEATURE_EMAILS', 'someone-else@example.com')
    })
    afterEach(() => vi.unstubAllEnvs())

    it('GET lists only coach, analyst and habits', async () => {
      expect(await (await GET()).json()).toEqual({ models: { coach: null, analyst: null, habits: null } })
    })

    it('PUT writes only those columns and leaves saved nutrition and meal overrides alone', async () => {
      const res = await put({ coach: 'openai/gpt-5-mini', nutrition: '', meal: null })
      expect(res.status).toBe(200)
      expect(updates[0]).toEqual({ ai_model_coach: 'openai/gpt-5-mini', ai_model_analyst: null, ai_model_habits: null, ai_model_chosen: true })
    })

    it('PUT refuses a value for a nutrition or meal role (404) without writing', async () => {
      const res = await put({ meal: 'openai/gpt-5-mini' })
      expect(res.status).toBe(404)
      expect(await res.json()).toMatchObject({ code: 'role_unavailable', role: 'meal' })
      expect(updates).toHaveLength(0)
    })
  })
})
