/**
 * The only function that builds health context for AI prompts (spec: athlete-profile-body-map,
 * Req 7.2, 7.3, 9.4). Pure, no I/O, no clock. Not wired into any prompt yet.
 *
 * Decisions (the spec is silent on these):
 * - Consent: without an active `ai_share` consent (kind 'ai_share', `withdrawn_at` null) the result
 *   is `{ shared: false }`. Date of birth, height and weight count as health data here, so nothing
 *   from this feature is sent. A `health_data` consent alone (storage) never allows sharing.
 * - Age is a 5-year band ("40–44"). From 90 the band is "90+". The date of birth and the birth year
 *   are never output.
 * - Weight is rounded to 1 kg and height to 1 cm. Metric values are rounded to whole numbers
 *   (bpm, kg, %).
 * - Dates are omitted. The metric `date` is used only to pick the latest value per metric.
 * - The `weight_kg` metric is not output. The profile weight is the current weight.
 * - Gender is output as stored (female, male, other, unspecified). A null gender is omitted.
 * - A missing, non-numeric or non-positive value is omitted. Nothing is defaulted.
 * - Output is built key by key from `AI_CONTEXT_KEYS` and `AI_METRIC_KEYS`. Anything else in the
 *   input (ids, emails, notes, timestamps) cannot reach the output.
 *
 * - Soreness (Phase 3, spec Req 4.15): `soreness` is `[{ region, value }]`, the latest rating per region
 *   from the last `SORENESS_WINDOW_DAYS` (7) days, region id and value 0-10 only. A rating is in the
 *   window when it is dated from `asOf` minus 7 days up to `asOf`, the same limit after which the
 *   map shows a rating unfilled. No date, no time, no note, no id. The key is left out when no rating
 *   qualifies. Region ids come from `lib/body/regions.ts`; an unknown id or a value that is not a
 *   whole number 0 to 10 is dropped. The 7-day window is an app choice (Decision 5).
 *
 * Extension point for injuries (Phase 4): add `injuries` to `AI_CONTEXT_KEYS` and to
 * `AiHealthContext`, add an `injuries` input, and build it in `buildAiHealthContext` from derived
 * categories only (body region, pain 0-10), never notes or timestamps.
 */

import type {
  AthleteGender,
  AthleteMetric,
  AthleteMetricSource,
  HealthConsent,
  Profile,
} from '@/types/database'
import { ageYears } from '@/lib/athlete/formulas'
import { REGION_IDS, isRegionId } from '@/lib/body/regions'
import { diffDays, isIsoDate } from '@/lib/plan/dates'

/** Keys of a shared context. A new field needs a change here. */
export const AI_CONTEXT_KEYS = [
  'shared',
  'ageBand',
  'gender',
  'heightCm',
  'weightKg',
  'metrics',
  'soreness',
] as const

/** Keys of one metric entry. */
export const AI_METRIC_KEYS = ['metric', 'value', 'source'] as const

/** Ratings older than this many days are not shared (app choice, Decision 5). */
export const SORENESS_WINDOW_DAYS = 7

/** Keys of one soreness entry. */
export const AI_SORENESS_KEYS = ['region', 'value'] as const

/** Metrics that can be shared. `weight_kg` is left out on purpose, see the file header. */
const SHAREABLE_METRICS: readonly AthleteMetric[] = ['resting_hr', 'max_hr', 'body_fat_pct']

export interface AiContextProfile {
  date_of_birth?: Profile['date_of_birth']
  height_cm?: Profile['height_cm']
  weight_kg?: Profile['weight_kg']
  gender?: Profile['gender']
}

export interface AiContextMetric {
  /** Used only to pick the latest value per metric. Never output. */
  date: string
  metric: AthleteMetric
  value: number
  source: AthleteMetricSource
}

export interface AiContextSoreness {
  /** Used only to pick the latest rating per region and the 7-day window. Never output. */
  local_date: string
  region: string
  value: number
}

export type AiContextConsent = Pick<HealthConsent, 'kind' | 'withdrawn_at'>

export interface AiContextInput {
  profile: AiContextProfile | null | undefined
  metrics: readonly AiContextMetric[]
  /** Ratings of the athlete. Only read when consent allows sharing. */
  soreness?: readonly AiContextSoreness[]
  consents: readonly AiContextConsent[]
  /** `YYYY-MM-DD`. The caller owns the clock. */
  asOf: string
}

export interface AiContextSorenessEntry {
  region: string
  value: number
}

export interface AiContextMetricEntry {
  metric: AthleteMetric
  value: number
  source: AthleteMetricSource
}

export type AiHealthContext =
  | { shared: false }
  | {
      shared: true
      ageBand?: string
      gender?: AthleteGender
      heightCm?: number
      weightKg?: number
      metrics: AiContextMetricEntry[]
      soreness?: AiContextSorenessEntry[]
    }

const GENDERS: readonly AthleteGender[] = ['female', 'male', 'other', 'unspecified']
const SOURCES: readonly AthleteMetricSource[] = [
  'athlete_entered',
  'medical_test',
  'activity_observed',
  'formula',
]

const isPositive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** True when the athlete has an `ai_share` consent that is not withdrawn. */
export function hasAiShareConsent(consents: readonly AiContextConsent[]): boolean {
  return consents.some((c) => c.kind === 'ai_share' && (c.withdrawn_at ?? null) === null)
}

/** 5-year band such as "40–44" (en dash). "90+" from 90. Null for a missing or invalid age. */
export function ageBand(age: number | null): string | null {
  if (age === null || !Number.isInteger(age) || age < 0) return null
  if (age >= 90) return '90+'
  const low = Math.floor(age / 5) * 5
  return `${low}–${low + 4}`
}

/** The one builder. Returns `{ shared: false }` unless the athlete consented to AI sharing. */
export function buildAiHealthContext(input: AiContextInput): AiHealthContext {
  if (!hasAiShareConsent(input.consents)) return { shared: false }

  const profile = input.profile ?? {}
  const band = ageBand(ageYears(profile.date_of_birth, input.asOf))

  const candidate: Record<(typeof AI_CONTEXT_KEYS)[number], unknown> = {
    shared: true,
    ageBand: band ?? undefined,
    gender: GENDERS.includes(profile.gender as AthleteGender) ? profile.gender : undefined,
    heightCm: isPositive(profile.height_cm) ? Math.round(profile.height_cm) : undefined,
    weightKg: isPositive(profile.weight_kg) ? Math.round(profile.weight_kg) : undefined,
    metrics: latestMetrics(input.metrics),
    soreness: recentSoreness(input.soreness ?? [], input.asOf),
  }

  const out: Record<string, unknown> = {}
  for (const key of AI_CONTEXT_KEYS) {
    if (candidate[key] !== undefined) out[key] = candidate[key]
  }
  return out as AiHealthContext
}

function latestMetrics(rows: readonly AiContextMetric[]): AiContextMetricEntry[] {
  const out: AiContextMetricEntry[] = []
  for (const metric of SHAREABLE_METRICS) {
    let best: AiContextMetric | null = null
    for (const r of rows) {
      if (r.metric !== metric || !isPositive(r.value) || !SOURCES.includes(r.source)) continue
      if (best === null || r.date >= best.date) best = r
    }
    if (best === null) continue
    const candidate: Record<(typeof AI_METRIC_KEYS)[number], unknown> = {
      metric,
      value: Math.round(best.value),
      source: best.source,
    }
    const entry: Record<string, unknown> = {}
    for (const key of AI_METRIC_KEYS) entry[key] = candidate[key]
    out.push(entry as unknown as AiContextMetricEntry)
  }
  return out
}

function recentSoreness(
  rows: readonly AiContextSoreness[],
  asOf: string
): AiContextSorenessEntry[] | undefined {
  if (!isIsoDate(asOf)) return undefined
  const latest = new Map<string, AiContextSoreness>()
  for (const r of rows) {
    if (!isRegionId(r.region) || !Number.isInteger(r.value) || r.value < 0 || r.value > 10) continue
    if (!isIsoDate(r.local_date)) continue
    const age = diffDays(r.local_date, asOf)
    if (age < 0 || age > SORENESS_WINDOW_DAYS) continue
    const best = latest.get(r.region)
    if (!best || r.local_date >= best.local_date) latest.set(r.region, r)
  }
  const out: AiContextSorenessEntry[] = []
  for (const region of REGION_IDS) {
    const r = latest.get(region)
    if (!r) continue
    const candidate: Record<(typeof AI_SORENESS_KEYS)[number], unknown> = { region, value: r.value }
    const entry: Record<string, unknown> = {}
    for (const key of AI_SORENESS_KEYS) entry[key] = candidate[key]
    out.push(entry as unknown as AiContextSorenessEntry)
  }
  return out.length > 0 ? out : undefined
}

export const AI_METRIC_SOURCE_LABEL: Record<AthleteMetricSource, string> = {
  athlete_entered: 'entered by the athlete',
  medical_test: 'medical test',
  activity_observed: 'observed in activities',
  formula: 'formula estimate',
}

const METRIC_LABEL: Record<AthleteMetric, { name: string; unit: string }> = {
  weight_kg: { name: 'Weight', unit: 'kg' },
  resting_hr: { name: 'Resting heart rate', unit: 'bpm' },
  max_hr: { name: 'Max heart rate', unit: 'bpm' },
  body_fat_pct: { name: 'Body fat', unit: '%' },
}

/**
 * Plain-text block for a prompt. English, like the other prompts. The reply language is set
 * separately by `replyLanguageInstruction`. Empty string when nothing is shared.
 */
export function renderAiHealthContext(ctx: AiHealthContext): string {
  if (!ctx.shared) return ''
  const lines = ['Athlete health summary (shared with consent):']
  if (ctx.ageBand) lines.push(`- Age band: ${ctx.ageBand}`)
  if (ctx.gender) lines.push(`- Gender: ${ctx.gender}`)
  if (ctx.heightCm !== undefined) lines.push(`- Height: ${ctx.heightCm} cm`)
  if (ctx.weightKg !== undefined) lines.push(`- Weight: ${ctx.weightKg} kg`)
  for (const m of ctx.metrics) {
    const { name, unit } = METRIC_LABEL[m.metric]
    lines.push(`- ${name}: ${m.value} ${unit} (${AI_METRIC_SOURCE_LABEL[m.source]})`)
  }
  if (ctx.soreness && ctx.soreness.length > 0) {
    lines.push(
      `- Soreness rated by the athlete (0-10): ${ctx.soreness.map((s) => `${s.region} ${s.value}`).join(', ')}`
    )
  }
  lines.push(
    'Say which of these values drove a suggestion. Present numbers as suggestions, not orders. Never name a diagnosis.'
  )
  return lines.join('\n')
}
