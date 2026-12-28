import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { FEATURES, NO_FEATURES, type EnabledFeatures, type Feature } from './types'

/**
 * Who has which module (server only). The single source is the `feature_access` table (migration 031),
 * edited by admins in the portal (/admin) without a redeploy. Rows are keyed by lowercase email.
 *
 * FAIL CLOSED: no row, no module. If the table cannot be read (migration 031 not applied, database
 * down), nobody has any module.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** Features granted to this email in the database. Empty on any error. */
export async function dbGrantedFeatures(email: string): Promise<Set<Feature>> {
  try {
    const admin = await createAdminClient()
    const { data, error } = await admin.from('feature_access').select('feature').eq('email', normalizeEmail(email))
    if (error || !data) return new Set()
    return new Set(data.map((r) => r.feature).filter((f): f is Feature => (FEATURES as readonly string[]).includes(f)))
  } catch {
    return new Set()
  }
}

export async function enabledFeatures(email: string | null | undefined): Promise<EnabledFeatures> {
  if (!email) return { ...NO_FEATURES }
  const granted = await dbGrantedFeatures(email)
  return Object.fromEntries(FEATURES.map((f) => [f, granted.has(f)])) as EnabledFeatures
}

export async function isFeatureEnabled(feature: Feature, email: string | null | undefined): Promise<boolean> {
  if (!email) return false
  return (await dbGrantedFeatures(email)).has(feature)
}
