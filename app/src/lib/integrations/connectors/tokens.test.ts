import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { getSession } from './tokens'
import { CONNECTOR_NOT_CONNECTED, CONNECTOR_UNAUTHORIZED, type ConnectorProvider } from './types'

/** Minimal admin client: one stored row, reversible "encryption" (enc: prefix), records upserts. */
function fakeAdmin(row: Record<string, unknown> | null) {
  const upserts: Record<string, unknown>[] = []
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: row, error: null }),
    upsert: async (r: Record<string, unknown>) => {
      upserts.push(r)
      return { error: null }
    },
  }
  const admin = {
    from: () => query,
    rpc: async (fn: string, args: Record<string, string>) =>
      fn === 'encrypt_api_key' ? { data: `enc:${args.key_text}`, error: null } : { data: args.key_enc.replace(/^enc:/, ''), error: null },
  }
  return { admin: admin as unknown as SupabaseClient<Database>, upserts }
}

const provider = (refresh: ConnectorProvider['refresh']) => ({ id: 'garmin', refresh }) as unknown as ConnectorProvider
const now = () => Math.floor(Date.now() / 1000)

describe('getSession', () => {
  it('throws when there is no connection', async () => {
    const { admin } = fakeAdmin(null)
    await expect(getSession(admin, 'u', provider(vi.fn()))).rejects.toThrow(CONNECTOR_NOT_CONNECTED)
  })

  it('returns the stored token while it is valid, without refreshing', async () => {
    const refresh = vi.fn()
    const { admin } = fakeAdmin({ access_token_enc: 'enc:tok', refresh_token_enc: 'enc:ref', expires_at: now() + 3600, external_user_id: 'x1' })
    expect(await getSession(admin, 'u', provider(refresh))).toEqual({ accessToken: 'tok', externalUserId: 'x1' })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('refreshes an expired token and stores the new tokens', async () => {
    const refresh = vi.fn(async () => ({ accessToken: 'new', refreshToken: 'ref2', expiresAt: now() + 3600, externalUserId: 'x1' }))
    const { admin, upserts } = fakeAdmin({ access_token_enc: 'enc:old', refresh_token_enc: 'enc:ref', expires_at: now() - 10, external_user_id: 'x1' })
    const s = await getSession(admin, 'u', provider(refresh))
    expect(refresh).toHaveBeenCalledWith('ref', { externalUserId: 'x1' })
    expect(s.accessToken).toBe('new')
    expect(upserts[0]).toMatchObject({ user_id: 'u', provider: 'garmin', access_token_enc: 'enc:new', refresh_token_enc: 'enc:ref2' })
  })

  it('asks to reconnect when the token expired and there is no refresh token', async () => {
    const { admin } = fakeAdmin({ access_token_enc: 'enc:old', refresh_token_enc: null, expires_at: now() - 10, external_user_id: null })
    await expect(getSession(admin, 'u', provider(vi.fn()))).rejects.toThrow(CONNECTOR_UNAUTHORIZED)
  })
})
