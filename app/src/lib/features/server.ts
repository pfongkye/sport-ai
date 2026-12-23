import 'server-only'
import { FEATURES, type EnabledFeatures, type Feature } from './types'

/**
 * Per-feature email lists (server only).
 *
 *   FEATURE_ROUTES_EMAILS="a@example.com, b@example.com"
 *   FEATURE_NUTRITION_EMAILS="a@example.com"
 *
 * Same format as ALLOWED_EMAILS (lib/auth/allow-list.ts): comma or whitespace separated, exact,
 * case-insensitive. UNLIKE ALLOWED_EMAILS this is FAIL CLOSED: unset or empty means the feature is
 * off for everyone, so a missing variable can never expose a module.
 *
 * Read on every call (not at import), so tests and a redeploy with new values behave the same.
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

export function isFeatureEnabled(feature: Feature, email: string | null | undefined): boolean {
  if (!email) return false
  return parseList(process.env[ENV_VAR[feature]]).has(email.trim().toLowerCase())
}

export function enabledFeatures(email: string | null | undefined): EnabledFeatures {
  return Object.fromEntries(FEATURES.map((f) => [f, isFeatureEnabled(f, email)])) as EnabledFeatures
}
