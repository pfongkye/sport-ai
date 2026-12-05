/**
 * Failure logging for route suggestion. Builds one structured line (see
 * lib/log.ts) with the failing stage, error, mapped status and upstream ORS
 * details, so a Cloud Run failure is diagnosable from logs alone.
 *
 * SECURITY: never logs the ORS key, coordinates, place text or home address.
 * Only the start-location SOURCE (a label) is recorded.
 */

import { describeError, log } from '@/lib/log'
import { NO_LOCATION } from './suggest'
import { orsErrorResponse } from './errors'
import type { SuggestTrace } from './trace'

export const ROUTE_SUGGEST_FAILED = 'route_suggest_failed'

/** Errors that mean "expected, user-facing" rather than a bug. */
const SENTINELS = new Set([
  NO_LOCATION,
  'ORS_LOOP_TOO_FAR',
  'ORS_NO_ROUTE',
  'ORS_RATE_LIMITED',
  'ORS_UNAUTHORIZED',
  'ORS_TIMEOUT',
  'ORS_UNAVAILABLE',
])

export interface SuggestLogContext {
  userId: string
  distanceKm: number
  terrain: string
  trace: SuggestTrace
  startedAt: number
}

/** Log a failed suggestion and return the mapped response unchanged. */
export function logSuggestFailure(err: unknown, ctx: SuggestLogContext): void {
  const mapped = orsErrorResponse(err)
  const message = err instanceof Error ? err.message : String(err)
  const isSentinel = SENTINELS.has(message)
  const severity = mapped.status >= 500 ? 'ERROR' : 'WARNING'
  log(severity, ROUTE_SUGGEST_FAILED, `Route suggestion failed at ${ctx.trace.stage}: ${message}`, {
    stage: ctx.trace.stage,
    status: mapped.status,
    sentinel: isSentinel ? message : null,
    startSource: ctx.trace.startSource ?? null,
    distanceKm: ctx.distanceKm,
    terrain: ctx.terrain,
    elapsedMs: Date.now() - ctx.startedAt,
    userId: ctx.userId,
    ...describeError(err, isSentinel),
  })
}
