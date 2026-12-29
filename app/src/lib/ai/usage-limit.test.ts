import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

let ownKey: string | null = null
let override: number | null | undefined = undefined
let globalValue: unknown = undefined
let claim: boolean | { error: unknown } = true
let tableError: { code: string } | null = null
const claims: { user: string; cap: number; day: string }[] = []

vi.mock('@/lib/i18n/api-error', () => ({
  apiError: async (key: string, status: number, extra?: object) => NextResponse.json({ error: key, ...extra }, { status }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (tableError && table !== 'user_settings') return { data: null, error: tableError }
            if (table === 'user_settings') return { data: { ai_api_key_enc: ownKey }, error: null }
            if (table === 'ai_user_limits') return { data: override === undefined ? null : { daily_cap: override }, error: null }
            return { data: globalValue === undefined ? null : { value: globalValue }, error: null }
          },
        }),
      }),
    }),
    rpc: async (_fn: string, a: { p_user_id: string; p_cap: number; p_day: string }) => {
      claims.push({ user: a.p_user_id, cap: a.p_cap, day: a.p_day })
      return typeof claim === 'object' ? { data: null, error: claim.error } : { data: claim, error: null }
    },
  }),
}))

import { enforceAiLimit, invalidateGlobalCap, __resetGlobalCap, usageDay } from './usage-limit'

beforeEach(() => {
  ownKey = null
  override = undefined
  globalValue = undefined
  claim = true
  tableError = null
  claims.length = 0
  __resetGlobalCap()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('enforceAiLimit', () => {
  it('lets everything through with no limit set and does not count', async () => {
    expect(await enforceAiLimit('u1')).toBeNull()
    expect(claims).toEqual([])
  })

  it('never limits an athlete with their own key', async () => {
    globalValue = { cap: 0 }
    ownKey = 'enc'
    expect(await enforceAiLimit('u1')).toBeNull()
    expect(claims).toEqual([])
  })

  it('claims one call against the global cap for today (UTC)', async () => {
    globalValue = { cap: 25 }
    expect(await enforceAiLimit('u1')).toBeNull()
    expect(claims).toEqual([{ user: 'u1', cap: 25, day: usageDay() }])
  })

  it('answers 429 when the cap is reached', async () => {
    globalValue = { cap: 25 }
    claim = false
    const res = await enforceAiLimit('u1')
    expect(res?.status).toBe(429)
    expect(await res!.json()).toMatchObject({ error: 'api.aiLimitReached', code: 'ai_limit_reached' })
  })

  it("the athlete's limit wins over the global one, including 0", async () => {
    globalValue = { cap: 25 }
    override = 3
    await enforceAiLimit('u1')
    expect(claims[0].cap).toBe(3)
    override = 0
    claim = false
    expect((await enforceAiLimit('u1'))?.status).toBe(429)
    expect(claims[1].cap).toBe(0)
  })

  it('an athlete limit applies even with no global limit', async () => {
    override = 5
    await enforceAiLimit('u1')
    expect(claims).toEqual([{ user: 'u1', cap: 5, day: usageDay() }])
  })

  it('ignores a malformed global value', async () => {
    globalValue = { cap: 'lots' }
    expect(await enforceAiLimit('u1')).toBeNull()
    expect(claims).toEqual([])
  })

  it('fails open when the tables are missing or the call errors', async () => {
    tableError = { code: '42P01' }
    expect(await enforceAiLimit('u1')).toBeNull()
    tableError = null
    invalidateGlobalCap()
    globalValue = { cap: 5 }
    claim = { error: { code: '42883' } }
    expect(await enforceAiLimit('u1')).toBeNull()
  })

  it('caches the global cap for 30 seconds until invalidated', async () => {
    globalValue = { cap: 5 }
    await enforceAiLimit('u1')
    globalValue = { cap: 9 }
    await enforceAiLimit('u1')
    expect(claims.map((c) => c.cap)).toEqual([5, 5])
    invalidateGlobalCap()
    await enforceAiLimit('u1')
    expect(claims[2].cap).toBe(9)
  })
})
