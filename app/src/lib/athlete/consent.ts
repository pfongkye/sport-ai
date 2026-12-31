import type { AthleteMetric, HealthConsentKind } from '@/types/database'

/**
 * Version stored with every consent row (health_consents.version). It names the consent text the
 * athlete saw: the `athleteSettings.consent.*` strings in the en and fr dictionaries.
 * Change the text, change this constant. `consent.test.ts` fails when the text changes alone.
 */
export const HEALTH_CONSENT_VERSION = '2026-12'

export const CONSENT_KINDS: readonly HealthConsentKind[] = ['health_data', 'ai_share']

/**
 * Metrics that need an active `health_data` consent to be saved: every metric except weight
 * (035 trigger). Used to disable the inputs without consent.
 */
export const CONSENT_BOUND_METRICS: readonly AthleteMetric[] = [
  'resting_hr',
  'max_hr',
  'body_fat_pct',
]

/**
 * Metrics deleted when the athlete withdraws the `health_data` consent: all of them, weight
 * included (decision of 31 Dec 2026). `profiles.weight_kg`, the current weight used by plan
 * generation and nutrition, is not an athlete_metrics row and is kept.
 */
export const METRICS_DELETED_ON_WITHDRAWAL: readonly AthleteMetric[] = [
  'weight_kg',
  'resting_hr',
  'max_hr',
  'body_fat_pct',
]
