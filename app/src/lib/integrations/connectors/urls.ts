import { resolvePublicOrigin as resolveOrigin } from '@/lib/public-origin'
import type { ConnectorId } from './types'

/** Public origin of the app behind a proxy or tunnel (lib/public-origin.ts, AGENTS.md #14). */
export function resolvePublicOrigin(request: Request): string {
  return resolveOrigin(request.headers, request.url)
}

/** The redirect URI to register at the provider: `<origin>/api/integrations/<id>/callback`. */
export function connectorRedirectUri(request: Request, id: ConnectorId): string {
  return `${resolvePublicOrigin(request)}/api/integrations/${id}/callback`
}

/** Where the OAuth callback sends the athlete back to, with a one-time status banner. */
export function connectorsPageUrl(origin: string, id: ConnectorId, status: string): string {
  return `${origin}/settings/connectors?connector=${id}&status=${status}`
}
