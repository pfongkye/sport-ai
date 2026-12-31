/**
 * Connector connections: store, read, refresh and delete OAuth tokens.
 *
 * Tokens are encrypted in public.connector_connections (migration 036) with the pgcrypto RPCs
 * encrypt_api_key / decrypt_api_key (service role only). This module is the only place that reads
 * the token columns. Call `getSession` before every provider request: it refreshes an expired token.
 * The table is not in the generated Database types, so it goes through an untyped client.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import {
  CONNECTOR_NOT_CONNECTED,
  CONNECTOR_UNAUTHORIZED,
  type ConnectorId,
  type ConnectorProvider,
  type ConnectorSession,
  type ConnectorTokens,
} from './types'

/** Refresh a bit early so a call does not race the expiry. */
const EXPIRY_SKEW_S = 120

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = SupabaseClient<any>
const table = (c: SupabaseClient<Database>) => (c as unknown as AnyClient).from('connector_connections')

export interface PublicConnection {
  provider: ConnectorId
  display_name: string | null
  external_user_id: string | null
  last_synced_at: string | null
}

async function encrypt(admin: SupabaseClient<Database>, plaintext: string): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await admin.rpc('encrypt_api_key' as any, { key_text: plaintext })
  if (error || !data) throw new Error(`Failed to encrypt connector token: ${error?.message}`)
  return data as string
}

async function decrypt(admin: SupabaseClient<Database>, enc: string): Promise<string> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await admin.rpc('decrypt_api_key' as any, { key_enc: enc })
  if (error || !data) throw new Error(`Failed to decrypt connector token: ${error?.message}`)
  return data as string
}

/** Insert or update the connection from fresh tokens. A null display name or athlete id never overwrites a stored one. */
export async function saveConnection(
  admin: SupabaseClient<Database>,
  userId: string,
  provider: ConnectorId,
  tokens: ConnectorTokens
): Promise<void> {
  const [accessEnc, refreshEnc] = await Promise.all([
    encrypt(admin, tokens.accessToken),
    tokens.refreshToken ? encrypt(admin, tokens.refreshToken) : Promise.resolve(null),
  ])
  const row: Record<string, unknown> = {
    user_id: userId,
    provider,
    access_token_enc: accessEnc,
    refresh_token_enc: refreshEnc,
    expires_at: tokens.expiresAt,
    updated_at: new Date().toISOString(),
  }
  if (tokens.scope) row.scope = tokens.scope
  if (tokens.externalUserId) row.external_user_id = tokens.externalUserId
  if (tokens.displayName) row.display_name = tokens.displayName
  const { error } = await table(admin).upsert(row, { onConflict: 'user_id,provider' })
  if (error) throw new Error(`Failed to save ${provider} connection: ${error.message}`)
}

/** The connections of one athlete, without tokens. Works with the athlete's own client (RLS). */
export async function listConnections(supabase: SupabaseClient<Database>, userId: string): Promise<PublicConnection[]> {
  const { data } = await table(supabase)
    .select('provider, display_name, external_user_id, last_synced_at')
    .eq('user_id', userId)
  return (data ?? []) as PublicConnection[]
}

/**
 * A live access token and the provider athlete id. Refreshes and stores new tokens when the access
 * token is expired. A refresh the provider refuses throws CONNECTOR_UNAUTHORIZED (the athlete must reconnect).
 */
export async function getSession(
  admin: SupabaseClient<Database>,
  userId: string,
  provider: ConnectorProvider
): Promise<ConnectorSession> {
  const { data, error } = await table(admin)
    .select('access_token_enc, refresh_token_enc, expires_at, external_user_id')
    .eq('user_id', userId)
    .eq('provider', provider.id)
    .maybeSingle()
  if (error) throw new Error(`Failed to read ${provider.id} connection: ${error.message}`)
  if (!data) throw new Error(CONNECTOR_NOT_CONNECTED)

  const row = data as {
    access_token_enc: string
    refresh_token_enc: string | null
    expires_at: number | null
    external_user_id: string | null
  }
  const now = Math.floor(Date.now() / 1000)
  if (row.expires_at == null || row.expires_at - EXPIRY_SKEW_S > now) {
    return { accessToken: await decrypt(admin, row.access_token_enc), externalUserId: row.external_user_id }
  }
  if (!row.refresh_token_enc) throw new Error(CONNECTOR_UNAUTHORIZED)

  const refreshed = await provider.refresh(await decrypt(admin, row.refresh_token_enc), {
    externalUserId: row.external_user_id,
  })
  await saveConnection(admin, userId, provider.id, refreshed)
  return { accessToken: refreshed.accessToken, externalUserId: refreshed.externalUserId ?? row.external_user_id }
}

export async function deleteConnection(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: ConnectorId
): Promise<void> {
  const { error } = await table(supabase).delete().eq('user_id', userId).eq('provider', provider)
  if (error) throw new Error(`Failed to disconnect ${provider}: ${error.message}`)
}

export async function markSynced(admin: SupabaseClient<Database>, userId: string, provider: ConnectorId): Promise<void> {
  await table(admin)
    .update({ last_synced_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('provider', provider)
}
