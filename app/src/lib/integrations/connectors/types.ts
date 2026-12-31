/**
 * Connector framework: a connector is an OAuth link to a sports platform that lets the athlete
 * import activities without Strava. Strava predates it and keeps its own code (lib/integrations/
 * strava); Garmin and COROS implement `ConnectorProvider`.
 *
 * Both providers deliver activities as FIT files, so the import reuses the FIT parser and the
 * shared insert path (dedup by external_id `<provider>_<activity id>`).
 */

export type ConnectorId = 'garmin' | 'coros'

export interface ConnectorTokens {
  accessToken: string
  refreshToken: string | null
  /** Unix epoch seconds, null when the provider does not say. */
  expiresAt: number | null
  scope?: string | null
  /** The provider's id for the athlete (Garmin userId, COROS openId). */
  externalUserId?: string | null
  displayName?: string | null
}

/** What a provider call needs: the live access token and the provider's athlete id. */
export interface ConnectorSession {
  accessToken: string
  externalUserId: string | null
}

/** One activity on the provider side, before import. */
export interface RemoteActivity {
  /** Stable provider id; the dedup id is `<provider>_<id>`. */
  id: string
  name: string
  /** Provider sport label, mapped to our sport types on import (from the FIT file). */
  sportType: string
  /** ISO 8601 UTC. */
  startedAt: string
  distanceM: number
  durationS: number
  /** Where the FIT file is. Absent when the provider has no file for this activity. */
  fileUrl?: string
}

export interface ConnectorProvider {
  id: ConnectorId
  /** Display name, same in every language. */
  name: string
  /** Env var names that must be set, for the error message and the docs. */
  envVars: readonly string[]
  /** True when the client id and secret are set on the server. */
  isConfigured(): boolean
  /** Whether the authorize request needs a PKCE challenge. */
  usesPkce: boolean
  buildAuthorizeUrl(a: { redirectUri: string; state: string; codeChallenge?: string }): string
  exchangeCode(a: { code: string; redirectUri: string; codeVerifier?: string }): Promise<ConnectorTokens>
  refresh(refreshToken: string, current: { externalUserId: string | null }): Promise<ConnectorTokens>
  /** Most recent activities first, at most `limit`. */
  listActivities(session: ConnectorSession, opts: { limit: number }): Promise<RemoteActivity[]>
  downloadFile(session: ConnectorSession, activity: RemoteActivity): Promise<Buffer>
  /** Tell the provider the athlete left. Best effort, errors are ignored by the caller. */
  revoke?(session: ConnectorSession): Promise<void>
}

/** Sentinel errors, mapped to HTTP statuses by errors.ts. */
export const CONNECTOR_NOT_CONNECTED = 'CONNECTOR_NOT_CONNECTED'
export const CONNECTOR_UNAUTHORIZED = 'CONNECTOR_UNAUTHORIZED'
export const CONNECTOR_RATE_LIMITED = 'CONNECTOR_RATE_LIMITED'
export const CONNECTOR_NOT_CONFIGURED = 'CONNECTOR_NOT_CONFIGURED'

/** Throw the right sentinel for a failed provider response, or a generic error with the body. */
export function providerHttpError(provider: string, what: string, status: number, body: string): Error {
  if (status === 401) return new Error(CONNECTOR_UNAUTHORIZED, { cause: body })
  if (status === 429) return new Error(CONNECTOR_RATE_LIMITED, { cause: body })
  return new Error(`${provider} ${what} failed (${status}): ${body.slice(0, 300)}`)
}

/** Read an env var, empty string counts as unset. */
export function env(name: string): string | undefined {
  const v = process.env[name]
  return v && v.trim() ? v.trim() : undefined
}
