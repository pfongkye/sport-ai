import type { SupabaseClient } from '@supabase/supabase-js'
import type { AthleteMetricSource, Database } from '@/types/database'
import { hasAiShareConsent } from '@/lib/privacy/ai-context'

/**
 * What the training recap needs about the athlete's max HR (spec Req 2.1, 7.2):
 * the latest stored `max_hr` metric with its source, and whether the athlete allows sharing
 * health data with the AI provider (an active `ai_share` consent, the same rule as
 * `buildAiHealthContext`).
 *
 * Fails safe: a read error gives no stored value and no consent, so the recap falls back to
 * Tanaka and nothing health-related reaches the AI. A missing table (migration 035 not applied)
 * is the same. Logs hold the user id and a Postgres code only (Req 7.6).
 */
export interface RecapMaxHrInputs {
  stored: { bpm: number; source: AthleteMetricSource } | null
  aiShare: boolean
}

export async function loadRecapMaxHr(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<RecapMaxHrInputs> {
  const [metric, consents] = await Promise.all([
    supabase
      .from('athlete_metrics')
      .select('value, source')
      .eq('user_id', userId)
      .eq('metric', 'max_hr')
      .order('date', { ascending: false })
      .limit(1),
    supabase
      .from('health_consents')
      .select('kind, withdrawn_at')
      .eq('user_id', userId)
      .is('withdrawn_at', null),
  ])
  if (metric.error || consents.error) {
    console.warn('[athlete/recap-max-hr] read failed, using the formula', {
      userId,
      pg: metric.error?.code ?? consents.error?.code ?? null,
    })
  }
  const row = metric.error ? undefined : metric.data?.[0]
  const bpm = row ? Number(row.value) : Number.NaN
  return {
    stored: row && Number.isFinite(bpm) ? { bpm, source: row.source } : null,
    aiShare: consents.error ? false : hasAiShareConsent(consents.data ?? []),
  }
}
