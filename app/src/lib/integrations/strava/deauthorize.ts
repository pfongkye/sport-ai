/**
 * Revoke the app's access at Strava (`POST https://www.strava.com/oauth/deauthorize`).
 *
 * Used by the disconnect route (and by account deletion). Deleting the stored tokens alone leaves
 * the authorisation alive at Strava, which keeps sending webhook events for the athlete.
 *
 * The result is a status plus a short code. Tokens, Strava ids and response bodies never leave
 * this module, so callers can log the status and code as they are.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { deauthorizeAccessToken } from './client'
import { STRAVA_NOT_CONNECTED } from './errors'
import { getValidAccessToken } from './tokens'

export type DeauthorizeResult =
  | { status: 'revoked' }
  | { status: 'not_connected' }
  | { status: 'failed'; code: DeauthorizeFailureCode }

/**
 * `read_failed`: the connection row could not be read.
 * `decrypt_failed`: the stored token could not be decrypted.
 * `refresh_failed`: the expired token could not be refreshed (Strava refused it, or no network).
 * `token_unavailable`: any other error before the call to Strava.
 * `http_<status>`: Strava answered the deauthorize call with that status.
 * `network`: the deauthorize call did not get an answer (connection error or timeout).
 */
export type DeauthorizeFailureCode =
  | 'read_failed'
  | 'decrypt_failed'
  | 'refresh_failed'
  | 'token_unavailable'
  | 'network'
  | `http_${number}`

export interface DeauthorizeDeps {
  /** Every call to Strava goes through this. Tests inject a fake. */
  fetch?: typeof fetch
}

/** Map an error from `getValidAccessToken` to a code. Looks at the message only, never returns it. */
function tokenFailureCode(err: unknown): DeauthorizeFailureCode {
  const msg = err instanceof Error ? err.message : ''
  if (msg.startsWith('Failed to read Strava connection')) return 'read_failed'
  if (msg.startsWith('Failed to decrypt Strava token')) return 'decrypt_failed'
  if (msg.startsWith('Strava token refresh failed') || err instanceof TypeError) {
    return 'refresh_failed'
  }
  return 'token_unavailable'
}

/**
 * `admin` must be the service-role client: the token columns are decrypted by RPCs that only
 * `service_role` can call. An expired access token is refreshed first (and the new tokens are
 * stored, as everywhere else) so Strava accepts the call. Never throws.
 */
export async function deauthorizeStrava(
  admin: SupabaseClient<Database>,
  userId: string,
  deps: DeauthorizeDeps = {}
): Promise<DeauthorizeResult> {
  const fetchImpl = deps.fetch ?? fetch

  let accessToken: string
  try {
    accessToken = await getValidAccessToken(admin, userId, fetchImpl)
  } catch (err) {
    if (err instanceof Error && err.message === STRAVA_NOT_CONNECTED) {
      return { status: 'not_connected' }
    }
    return { status: 'failed', code: tokenFailureCode(err) }
  }

  try {
    const res = await deauthorizeAccessToken(accessToken, fetchImpl)
    if (res.ok) return { status: 'revoked' }
    return { status: 'failed', code: `http_${res.status}` }
  } catch {
    return { status: 'failed', code: 'network' }
  }
}
