import { coros } from './coros'
import { garmin } from './garmin'
import type { ConnectorId, ConnectorProvider } from './types'

/** Every connector except Strava, in the order the Connectors page shows them. */
export const CONNECTORS: readonly ConnectorProvider[] = [garmin, coros]

export function getConnector(id: string): ConnectorProvider | undefined {
  return CONNECTORS.find((c) => c.id === id)
}

export function isConnectorId(id: string): id is ConnectorId {
  return CONNECTORS.some((c) => c.id === id)
}
