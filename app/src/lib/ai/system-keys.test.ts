import { describe, it, expect, vi, beforeEach } from 'vitest'

let rows: { provider: string; api_key_enc: string }[] = []
let readFails = false
const select = vi.fn(async () => (readFails ? { data: null, error: { code: '42P01' } } : { data: rows, error: null }))
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => ({
    from: () => ({ select }),
    rpc: async (_fn: string, { key_enc }: { key_enc: string }) => ({ data: key_enc.replace(/^enc:/, ''), error: null }),
  }),
}))

import { __setSystemKeySnapshot, invalidateSystemKeys, primeSystemKeys, systemKeyFor, systemKeySource } from './system-keys'
import { isAiConfigured } from './provider'

beforeEach(() => {
  rows = []
  readFails = false
  select.mockClear()
  __setSystemKeySnapshot({})
  invalidateSystemKeys()
})

describe('system key precedence', () => {
  it('uses the portal key before the env variable', async () => {
    rows = [{ provider: 'openai', api_key_enc: 'enc:sk-portal' }]
    await primeSystemKeys()
    const env = { OPENAI_API_KEY: 'sk-env' }
    expect(systemKeyFor('openai', env)).toBe('sk-portal')
    expect(systemKeySource('openai', env)).toBe('database')
  })
  it('falls back to the env variable, then to nothing', async () => {
    await primeSystemKeys()
    expect(systemKeyFor('openai', { OPENAI_API_KEY: 'sk-env' })).toBe('sk-env')
    expect(systemKeySource('openai', { OPENAI_API_KEY: 'sk-env' })).toBe('env')
    expect(systemKeyFor('anthropic', {})).toBeNull()
    expect(systemKeySource('anthropic', {})).toBe('none')
  })
  it('keeps providers apart', async () => {
    rows = [{ provider: 'openai', api_key_enc: 'enc:sk-portal' }]
    await primeSystemKeys()
    expect(systemKeyFor('anthropic', {})).toBeNull()
  })
  it('uses the env variable when the table cannot be read', async () => {
    readFails = true
    await primeSystemKeys()
    expect(systemKeyFor('openai', { OPENAI_API_KEY: 'sk-env' })).toBe('sk-env')
  })
  it('reads the database at most once per 30 seconds until invalidated', async () => {
    await primeSystemKeys()
    await primeSystemKeys()
    expect(select).toHaveBeenCalledTimes(1)
    invalidateSystemKeys()
    await primeSystemKeys()
    expect(select).toHaveBeenCalledTimes(2)
  })
  it('a removed portal key stops applying after invalidation', async () => {
    rows = [{ provider: 'openai', api_key_enc: 'enc:sk-portal' }]
    await primeSystemKeys()
    rows = []
    invalidateSystemKeys()
    await primeSystemKeys()
    expect(systemKeyFor('openai', {})).toBeNull()
  })
  it('isAiConfigured counts the portal key', async () => {
    expect(isAiConfigured('mistral', null, {})).toBe(false)
    rows = [{ provider: 'mistral', api_key_enc: 'enc:mk-portal' }]
    invalidateSystemKeys()
    await primeSystemKeys()
    expect(isAiConfigured('mistral', null, {})).toBe(true)
  })
})
