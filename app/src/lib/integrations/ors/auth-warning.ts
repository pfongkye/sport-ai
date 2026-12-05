/**
 * One-time owner-facing warning for ORS key problems. Kept import-free of the
 * ORS client so the client can call it without a cycle.
 */

import { log } from '@/lib/log'

let authWarned = false

/**
 * Warn (once per process) that ORS rejected the key or none is set. Safe to call
 * on every failure.
 */
export function warnOrsAuth(reason: 'missing' | 'rejected', upstreamStatus?: number): void {
  if (authWarned) return
  authWarned = true
  log(
    'ERROR',
    'ors_auth_problem',
    reason === 'missing'
      ? 'ORS_API_KEY is not set. Set it on the Cloud Run service to enable route suggestions.'
      : `ORS rejected the API key (HTTP ${upstreamStatus}). ORS_API_KEY is invalid, revoked or its quota is exhausted.`,
    { env: 'ORS_API_KEY', reason, upstreamStatus: upstreamStatus ?? null, sentinel: 'ORS_UNAUTHORIZED' }
  )
}

/** Test hook: reset the once-per-process latch. */
export function resetOrsAuthWarning(): void {
  authWarned = false
}
