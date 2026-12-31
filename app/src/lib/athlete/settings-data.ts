import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  AthleteGender,
  AthleteMetric,
  CalcConstant,
  Database,
  HealthConsent,
  HealthConsentKind,
} from '@/types/database'
import {
  ATHLETE_METRICS,
  loadLatestMetrics,
  resolveMaxHr,
  storedValue,
  type CurrentMetricValue,
} from './metrics'
import { loadObservedMaxHr, type ObservedMaxHr } from './observed-hr'

/** Everything the settings section shows, read with the signed-in client (owner RLS). */
export interface AthleteSettingsData {
  gender: AthleteGender | null
  calcConstant: CalcConstant | null
  /** The active consent row per kind, or null. */
  consents: Record<HealthConsentKind, HealthConsent | null>
  metrics: Record<AthleteMetric, CurrentMetricValue | null>
  observedMaxHr: ObservedMaxHr | null
}

const CONSENT_COLUMNS = 'id, user_id, kind, version, granted_at, withdrawn_at'

/**
 * Loads the athlete parameters for the settings page. Returns null when a required read fails
 * (for example migration 035 is not applied): the page then shows a short notice instead of failing.
 * Same resolution rules as GET /api/athlete/metrics (`resolveMaxHr`, `storedValue`).
 */
export async function loadAthleteSettings(
  supabase: SupabaseClient<Database>,
  userId: string,
  asOf: string
): Promise<AthleteSettingsData | null> {
  const [profile, consentRows, latest, observed] = await Promise.all([
    supabase
      .from('profiles')
      .select('date_of_birth, gender, calc_constant')
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('health_consents')
      .select(CONSENT_COLUMNS)
      .eq('user_id', userId)
      .is('withdrawn_at', null),
    loadLatestMetrics(supabase, userId),
    loadObservedMaxHr(supabase, userId, asOf),
  ])
  if (profile.error || consentRows.error) {
    console.error('[athlete/settings] load failed', {
      userId,
      pg: profile.error?.code ?? consentRows.error?.code ?? null,
    })
    return null
  }

  const consents: AthleteSettingsData['consents'] = { health_data: null, ai_share: null }
  for (const row of (consentRows.data ?? []) as HealthConsent[]) consents[row.kind] = row

  const maxHr = resolveMaxHr({
    stored: latest.max_hr,
    observed,
    dateOfBirth: profile.data?.date_of_birth ?? null,
    asOf,
  })
  const metrics = {} as AthleteSettingsData['metrics']
  for (const m of ATHLETE_METRICS) {
    const row = latest[m]
    metrics[m] = m === 'max_hr' ? maxHr.current : row ? storedValue(row) : null
  }
  return {
    gender: (profile.data?.gender as AthleteGender | null | undefined) ?? null,
    calcConstant: (profile.data?.calc_constant as CalcConstant | null | undefined) ?? null,
    consents,
    metrics,
    observedMaxHr: maxHr.suggestion,
  }
}
