import {
  CONNECTOR_NOT_CONFIGURED,
  CONNECTOR_NOT_CONNECTED,
  CONNECTOR_RATE_LIMITED,
  CONNECTOR_UNAUTHORIZED,
} from './types'

/** Map a connector error to an HTTP status and an English message (the UI replaces it by a translated one). */
export function connectorErrorResponse(name: string, err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err)
  if (msg === CONNECTOR_NOT_CONNECTED) return { status: 409, message: `${name} is not connected. Connect it in Settings first.` }
  if (msg === CONNECTOR_UNAUTHORIZED) return { status: 401, message: `${name} access was revoked or expired. Reconnect ${name} in Settings.` }
  if (msg === CONNECTOR_RATE_LIMITED) return { status: 429, message: `${name} rate limit hit. Try again in a few minutes.` }
  if (msg === CONNECTOR_NOT_CONFIGURED) return { status: 503, message: `${name} is not configured on this server.` }
  return { status: 500, message: msg || `${name} request failed` }
}
