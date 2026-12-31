import type { AthleteMetric, HealthConsentKind } from '@/types/database'

/**
 * Version stored with every consent row (health_consents.version). It names the consent text the
 * athlete saw: the `athleteSettings.consent.*` strings in the en and fr dictionaries.
 * Change the text, change this constant. `consent.test.ts` fails when the text changes alone.
 */
export const HEALTH_CONSENT_VERSION = '2026-12'

export const CONSENT_KINDS: readonly HealthConsentKind[] = ['health_data', 'ai_share']

/**
 * Metrics stored under the `health_data` consent: every metric except weight (035 trigger).
 * Withdrawing that consent deletes these rows (GDPR Art. 7(3) and 17(1)(b)).
 */
export const CONSENT_BOUND_METRICS: readonly AthleteMetric[] = [
  'resting_hr',
  'max_hr',
  'body_fat_pct',
]
