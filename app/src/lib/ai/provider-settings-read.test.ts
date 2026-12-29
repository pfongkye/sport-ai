import { describe, it, expect, vi, beforeEach } from 'vitest'

const reads: string[] = []
let missing: string[] = []
const row = {
  user_id: 'u1',
  ai_provider: 'openai',
  ai_model: 'gpt-4o',
  ai_api_key_enc: null,
  ai_model_coach: null,
  ai_model_chosen: false,
}
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => ({
      select: (columns: string) => {
        if (table !== 'user_settings') return { eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }
        reads.push(columns)
        const gone = missing.find((m) => columns.includes(m))
        return { eq: () => ({ single: async () => (gone ? { data: null, error: { code: '42703' } } : { data: row, error: null }) }) }
      },
    }),
  }),
}))

import { resolveUserAISettings } from './provider'
import { __setDefaultModels } from './default-models'

beforeEach(() => {
  reads.length = 0
  missing = []
  __setDefaultModels({ openai: { default: 'gpt-admin' } })
})

describe('resolveUserAISettings and the athlete choice record', () => {
  it('reads ai_model_chosen with the other columns', async () => {
    await resolveUserAISettings('u1')
    expect(reads[0]).toContain('ai_model_chosen')
  })

  it('applies the admin default to an athlete who never chose', async () => {
    expect((await resolveUserAISettings('u1')).settings?.ai_model).toBe('gpt-admin')
  })

  it('returns what the athlete saved when asked to skip admin defaults', async () => {
    expect((await resolveUserAISettings('u1', { applyAdminDefaults: false })).settings?.ai_model).toBe('gpt-4o')
  })

  it('falls back to the older column sets when migration 034 or 028 is missing', async () => {
    missing = ['ai_model_chosen']
    const a = await resolveUserAISettings('u1')
    expect(a.settings).not.toBeNull()
    expect(reads).toHaveLength(2)
    expect(reads[1]).not.toContain('ai_model_chosen')
    expect(reads[1]).toContain('ai_model_habits')
    reads.length = 0
    missing = ['ai_model_chosen', 'ai_model_habits']
    await resolveUserAISettings('u1')
    expect(reads).toHaveLength(3)
    expect(reads[2]).not.toContain('ai_model_habits')
  })
})
