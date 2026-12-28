import 'server-only'
import { notFound } from 'next/navigation'
import type { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { isFeatureEnabled } from './server'
import type { Feature } from './types'

/**
 * API guard. Call right after the 401 check:
 *   const off = await requireFeature('nutrition', user.email); if (off) return off
 * Answers 404 (not 403) so a disabled module looks the same as one that does not exist.
 */
export async function requireFeature(
  feature: Feature,
  email: string | null | undefined
): Promise<NextResponse | null> {
  return (await isFeatureEnabled(feature, email)) ? null : apiError('api.featureUnavailable', 404)
}

/** Page guard: renders the standard 404 when the feature is off for this athlete. */
export async function requireFeaturePage(feature: Feature, email: string | null | undefined): Promise<void> {
  if (!(await isFeatureEnabled(feature, email))) notFound()
}
