import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  AthleteMetric,
  AthleteMetricRow,
  AthleteMetricSource,
  Database,
} from '@/types/database'
import { maxHrTanaka, type FormulaId } from './formulas'
import type { ObservedMaxHr } from './observed-hr'

/**
 * Current value of each athlete metric and where it comes from (Req 2.1-2.3, 9.3).
 *
 * Rules:
 * - A stored row is the athlete's value: the latest date per metric wins (design.md). Its source
 *   (athlete_entered, medical_test, activity_observed once accepted, formula) is shown with its date.
 * - With no stored row, max HR falls back to the Tanaka estimate, labelled `estimate` (Req 2.1).
 *   Resting HR, weight and body fat have no formula: they stay null. Nothing is invented.
 * - The observed max HR is never the current value. It is returned as a suggestion when it differs
 *   from the current value (Req 2.2).
 */

export const ATHLETE_METRICS: readonly AthleteMetric[] = [
  'weight_kg',
  'resting_hr',
  'max_hr',
  'body_fat_pct',
]

const COLUMNS = 'user_id, date, metric, value, source, confirmed_deviation, created_at, updated_at'

export interface StoredMetricValue {
  kind: 'athlete_entered'
  value: number
  source: AthleteMetricSource
  date: string
  confirmedDeviation: boolean
}

export interface EstimatedMetricValue {
  kind: 'estimate'
  value: number
  source: 'formula'
  formulaId: FormulaId
  formula: string
  citation: string
}

export type CurrentMetricValue = StoredMetricValue | EstimatedMetricValue

export interface MaxHrResolution {
  current: CurrentMetricValue | null
  /** Highest in-bounds value seen in activities, when it differs from `current`. */
  suggestion: ObservedMaxHr | null
}

/** Pure: latest row per metric (by date, then updated_at). */
export function latestByMetric(
  rows: AthleteMetricRow[]
): Partial<Record<AthleteMetric, AthleteMetricRow>> {
  const out: Partial<Record<AthleteMetric, AthleteMetricRow>> = {}
  for (const r of rows) {
    const prev = out[r.metric]
    if (!prev || r.date > prev.date || (r.date === prev.date && r.updated_at > prev.updated_at))
      out[r.metric] = r
  }
  return out
}

/**
 * Row as the athlete's value. A row stored with source `formula` stays labelled an estimate in
 * the UI through its source; `kind` says it was stored, so it is not recomputed.
 */
export function storedValue(row: AthleteMetricRow): StoredMetricValue {
  return {
    kind: 'athlete_entered',
    value: Number(row.value),
    source: row.source,
    date: row.date,
    confirmedDeviation: row.confirmed_deviation,
  }
}

/** Pure: max HR precedence of Req 2.1, with the observed value as a separate suggestion. */
export function resolveMaxHr(input: {
  stored: AthleteMetricRow | null | undefined
  observed: ObservedMaxHr | null | undefined
  dateOfBirth: string | null | undefined
  asOf: string
}): MaxHrResolution {
  let current: CurrentMetricValue | null = null
  if (input.stored) current = storedValue(input.stored)
  else {
    const est = maxHrTanaka(input.dateOfBirth, input.asOf)
    if (est)
      current = {
        kind: 'estimate',
        value: est.bpm,
        source: 'formula',
        formulaId: est.formulaId,
        formula: est.formula,
        citation: est.source,
      }
  }
  const observed = input.observed ?? null
  const suggestion = observed && (!current || observed.bpm !== current.value) ? observed : null
  return { current, suggestion }
}

/**
 * Pure: reference value for the 10% deviation rule (Req 2.5): the previous stored value, or the
 * formula value when none exists. Only max HR has a formula; other metrics with nothing stored
 * have no reference, so there is nothing to confirm.
 */
export function deviationReference(
  metric: AthleteMetric,
  stored: AthleteMetricRow | null | undefined,
  formula: { dateOfBirth: string | null | undefined; asOf: string }
): number | null {
  if (stored) return Number(stored.value)
  if (metric === 'max_hr') return maxHrTanaka(formula.dateOfBirth, formula.asOf)?.bpm ?? null
  return null
}

/**
 * Loads the latest stored row of each metric: one query per metric with `limit(1)`, so a long
 * weight history is never read in full. RLS limits rows to the signed-in athlete; `userId` is
 * also filtered so the service role gives the same result. Errors give no row for that metric.
 */
export async function loadLatestMetrics(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<Partial<Record<AthleteMetric, AthleteMetricRow>>> {
  const results = await Promise.all(
    ATHLETE_METRICS.map((metric) =>
      supabase
        .from('athlete_metrics')
        .select(COLUMNS)
        .eq('user_id', userId)
        .eq('metric', metric)
        .order('date', { ascending: false })
        .limit(1)
    )
  )
  const rows: AthleteMetricRow[] = []
  for (const { data, error } of results) {
    if (!error && data?.length) rows.push(data[0] as AthleteMetricRow)
  }
  return latestByMetric(rows)
}
