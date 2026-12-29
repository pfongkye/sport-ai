import { describe, it, expect, vi, beforeEach } from 'vitest'

let tableError: { code?: string } | null = null
let fnError: { code?: string } | null = null
let fnArgs: unknown = null
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => ({
    from: () => ({ select: () => ({ limit: async () => ({ data: [], error: tableError }) }) }),
    rpc: async (_n: string, args: unknown) => ((fnArgs = args), { data: false, error: fnError }),
  }),
}))
vi.mock('@/lib/auth/allow-list', () => ({}))

import { limitsStatus } from './data'

beforeEach(() => {
  tableError = null
  fnError = null
  fnArgs = null
})

describe('limitsStatus', () => {
  it('is ok when the table and the function answer, and the probe cannot write (cap 0)', async () => {
    expect(await limitsStatus()).toEqual({ ok: true })
    expect(fnArgs).toMatchObject({ p_cap: 0 })
  })
  it('says the migration is missing for a missing table or function', async () => {
    tableError = { code: '42P01' }
    expect(await limitsStatus()).toEqual({ ok: false, reason: 'migration' })
    tableError = null
    fnError = { code: 'PGRST202' }
    expect(await limitsStatus()).toEqual({ ok: false, reason: 'migration' })
  })
  it('says database for any other error', async () => {
    tableError = { code: '08006' }
    expect(await limitsStatus()).toEqual({ ok: false, reason: 'database' })
    tableError = null
    fnError = {}
    expect(await limitsStatus()).toEqual({ ok: false, reason: 'database' })
  })
})
