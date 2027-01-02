import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

export const EXPORT_SCHEMA = 'sport-ai.health-export'
export const EXPORT_VERSION = 1

const PROFILE_COLUMNS = 'date_of_birth, height_cm, weight_kg, gender, calc_constant'
const METRIC_COLUMNS = 'date, metric, value, source, confirmed_deviation, created_at, updated_at'
const SORENESS_COLUMNS = 'local_date, region, value, created_at, updated_at'
const CONSENT_COLUMNS = 'id, kind, version, granted_at, withdrawn_at'

type Tables = Database['public']['Tables']

export interface HealthExport {
  schema: typeof EXPORT_SCHEMA
  version: typeof EXPORT_VERSION
  exported_at: string
  profile: Pick<
    Tables['profiles']['Row'],
    'date_of_birth' | 'height_cm' | 'weight_kg' | 'gender' | 'calc_constant'
  > | null
  athlete_metrics: Omit<Tables['athlete_metrics']['Row'], 'user_id'>[]
  region_soreness: Omit<Tables['region_soreness']['Row'], 'id' | 'user_id'>[]
  health_consents: Omit<Tables['health_consents']['Row'], 'user_id'>[]
}

export type ExportResult = { ok: true; data: HealthExport } | { ok: false; code: string | null }

/**
 * The athlete's health data from the athlete-profile feature (spec Req 7.5): five profile fields,
 * every `athlete_metrics` row, every `region_soreness` row and every `health_consents` row. Uses the caller's own client
 * (RLS) with an explicit user filter on top. Columns are listed so a later column cannot leak in.
 */
export async function buildHealthExport(
  supabase: SupabaseClient<Database>,
  userId: string,
  now: Date = new Date()
): Promise<ExportResult> {
  const [profile, metrics, soreness, consents] = await Promise.all([
    supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
    supabase
      .from('athlete_metrics')
      .select(METRIC_COLUMNS)
      .eq('user_id', userId)
      .order('date', { ascending: true })
      .order('metric', { ascending: true }),
    supabase
      .from('region_soreness')
      .select(SORENESS_COLUMNS)
      .eq('user_id', userId)
      .order('local_date', { ascending: true })
      .order('region', { ascending: true }),
    supabase
      .from('health_consents')
      .select(CONSENT_COLUMNS)
      .eq('user_id', userId)
      .order('granted_at', { ascending: true }),
  ])
  const error = profile.error ?? metrics.error ?? soreness.error ?? consents.error
  if (error) return { ok: false, code: error.code ?? null }

  return {
    ok: true,
    data: {
      schema: EXPORT_SCHEMA,
      version: EXPORT_VERSION,
      exported_at: now.toISOString(),
      profile: profile.data as HealthExport['profile'],
      athlete_metrics: (metrics.data ?? []) as unknown as HealthExport['athlete_metrics'],
      region_soreness: (soreness.data ?? []) as unknown as HealthExport['region_soreness'],
      health_consents: (consents.data ?? []) as unknown as HealthExport['health_consents'],
    },
  }
}
