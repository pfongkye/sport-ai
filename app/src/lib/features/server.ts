import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { FEATURES, NO_FEATURES, type EnabledFeatures, type Feature } from './types'

/**
 * Who has which module (server only). An athlete has a module when EITHER source says so:
 *
 *  1. the env list (bootstrap, fail closed):
 *       FEATURE_ROUTES_EMAILS="a@example.com, b@example.com"
 *       FEATURE_NUTRITION_EMAILS="a@example.com"
 *     Same format as ALLOWED_EMAILS: comma or whitespace separated, exact, case-insensitive.
 *     Unset or empty means nobody.
 *  2. a grant in `feature_access` (migration 031), edited in the admin portal without a redeploy.
 *
 * The portal can revoke only database grants. An email listed in the env variable stays enabled until
 * the variable is changed, and the portal shows it as such.
 *
 * Fail closed on errors too: if the grants cannot be read (migration 031 not applied yet, database
 * down), only the env lists count. Env lists are read on every call (not at import).
 */
const ENV_VAR: Record<Feature, string> = {
  routes: 'FEATURE_ROUTES_EMAILS',
  nutrition: 'FEATURE_NUTRITION_EMAILS',
}

function parseList(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(/[,\s]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  )
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** True when the env variable lists this email. Synchronous, no database. */
export function isFeatureInEnv(feature: Feature, email: string | null | undefined): boolean {
  if (!email) return false
  return parseList(process.env[ENV_VAR[feature]]).has(normalizeEmail(email))
}

/** Every email listed in the env variable of a feature. */
export function envFeatureEmails(feature: Feature): string[] {
  return [...parseList(process.env[ENV_VAR[feature]])]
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
  return Object.fromEntries(FEATURES.map((f) => [f, granted.has(f) || isFeatureInEnv(f, email)])) as EnabledFeatures
}

export async function isFeatureEnabled(feature: Feature, email: string | null | undefined): Promise<boolean> {
  if (!email) return false
  if (isFeatureInEnv(feature, email)) return true
  return (await dbGrantedFeatures(email)).has(feature)
}
