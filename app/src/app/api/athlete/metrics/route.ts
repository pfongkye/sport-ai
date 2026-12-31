import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError } from '@/lib/i18n/api-error'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import {
  ATHLETE_METRICS,
  deviationReference,
  loadLatestMetrics,
  resolveMaxHr,
  storedValue,
  type CurrentMetricValue,
} from '@/lib/athlete/metrics'
import { loadObservedMaxHr, type ObservedMaxHr } from '@/lib/athlete/observed-hr'
import { decideMetricWrite } from '@/lib/athlete/validate'
import { isIsoDate, localDateInTz } from '@/lib/plan/dates'
import { readTzCookie } from '@/lib/plan/request-timezone'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'
import type { AthleteMetric, AthleteMetricRow } from '@/types/database'

export const runtime = 'nodejs'

type DbError = { code?: string } | null

async function today(): Promise<string> {
  const tz = resolveAthleteTimeZone({ cookieTz: await readTzCookie() })
  return localDateInTz(new Date(), tz)
}

/**
 * Logs the Postgres code only (never the message: a check-violation message contains the row, so the
 * value) and answers with a localized error. A missing table (migration 035 not applied) gets its own key.
 */
async function dbError(label: string, error: DbError, userId: string): Promise<NextResponse> {
  const code = error?.code ?? null
  console.error(`[athlete/metrics] ${label}`, { userId, pg: code })
  const missing = code === '42P01' || code === 'PGRST205'
  return missing
    ? apiError('api.athleteMetricsMigrationMissing', 500, { code: 'db_migration_missing' })
    : apiError('api.athleteMetricsFailed', 500)
}

/** Active `health_data` consent (Req 7.1). `null` when the lookup failed. */
async function hasHealthConsent(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string
): Promise<{ ok: true; consent: boolean } | { ok: false; error: DbError }> {
  const { data, error } = await supabase
    .from('health_consents')
    .select('id')
    .eq('user_id', userId)
    .eq('kind', 'health_data')
    .is('withdrawn_at', null)
    .limit(1)
  if (error) return { ok: false, error }
  return { ok: true, consent: (data?.length ?? 0) > 0 }
}

async function dateOfBirth(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string
): Promise<string | null> {
  const { data } = await supabase
    .from('profiles')
    .select('date_of_birth')
    .eq('id', userId)
    .maybeSingle()
  return (data?.date_of_birth as string | null | undefined) ?? null
}

/** Current value of each metric. Max HR falls back to the Tanaka estimate; the others stay null. */
function currentValues(
  latest: Partial<Record<AthleteMetric, AthleteMetricRow>>,
  observed: ObservedMaxHr | null,
  dob: string | null,
  asOf: string
): {
  metrics: Record<AthleteMetric, CurrentMetricValue | null>
  observedMaxHr: ObservedMaxHr | null
} {
  const maxHr = resolveMaxHr({ stored: latest.max_hr, observed, dateOfBirth: dob, asOf })
  const metrics = {} as Record<AthleteMetric, CurrentMetricValue | null>
  for (const m of ATHLETE_METRICS) {
    const row = latest[m]
    metrics[m] = m === 'max_hr' ? maxHr.current : row ? storedValue(row) : null
  }
  return { metrics, observedMaxHr: maxHr.suggestion }
}

/**
 * GET /api/athlete/metrics
 * `{ asOf, healthConsent, metrics: { <metric>: current | null }, observedMaxHr }`, read with the
 * signed-in client (RLS). `current` is `{ kind: 'athlete_entered', value, source, date, confirmedDeviation }`
 * or, for max HR with nothing stored and a date of birth, `{ kind: 'estimate', value, source: 'formula', ... }`.
 * `observedMaxHr` is a suggestion, never the current value (Req 2.2).
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const asOf = await today()
  const [consent, latest, observed, dob] = await Promise.all([
    hasHealthConsent(supabase, user.id),
    loadLatestMetrics(supabase, user.id),
    loadObservedMaxHr(supabase, user.id, asOf),
    dateOfBirth(supabase, user.id),
  ])
  if (!consent.ok) return dbError('consent lookup failed', consent.error, user.id)

  const { metrics, observedMaxHr } = currentValues(latest, observed, dob, asOf)
  return NextResponse.json({ asOf, healthConsent: consent.consent, metrics, observedMaxHr })
}

const bodySchema = z.object({
  metric: z.enum(['weight_kg', 'resting_hr', 'max_hr', 'body_fat_pct']),
  value: z.number().finite(),
  // `formula` is never accepted from a client. `activity_observed` is checked against the suggestion below.
  source: z.enum(['athlete_entered', 'medical_test', 'activity_observed']).optional(),
  date: z.string().optional(),
  confirmedDeviation: z.boolean().optional(),
})

/**
 * POST /api/athlete/metrics
 * Body `{ metric, value, source?, date?, confirmedDeviation? }`. `source` defaults to `athlete_entered`,
 * `date` to the athlete's local today.
 * 200 `{ row, current, profileSync }` | 400 invalid body, source, future date or out of bounds (`bounds`)
 * | 401 | 403 no active health_data consent (non-weight metrics) | 409 deviation of 10% or more without
 * `confirmedDeviation: true` (`deviation`, `reference`, `value`) | 500.
 * The row is written with the service role (035 grants the athlete no INSERT/UPDATE); `user_id` is the session user.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return apiError('api.invalidJson', 400)
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return apiError('api.athleteMetricInvalid', 400)
  const { metric, confirmedDeviation } = parsed.data
  const source = parsed.data.source ?? 'athlete_entered'
  // The column is numeric(6,2): round first so the bounds check sees what would be stored.
  const value = Math.round(parsed.data.value * 100) / 100

  const asOf = await today()
  const date = parsed.data.date ?? asOf
  if (!isIsoDate(date)) return apiError('api.athleteMetricInvalid', 400)
  if (date > asOf) return apiError('api.athleteMetricFutureDate', 400)

  // Bounds before anything else is read (Req 2.6); confirmation never overrides them.
  const bounds = decideMetricWrite({ metric, reference: null, next: value })
  if (bounds.decision === 'reject') {
    return apiError('api.athleteMetricOutOfBounds', 400, { metric, value, bounds: bounds.bounds })
  }

  // Consent (Req 7.1): weight is the only metric allowed without it. The DB trigger is the backstop.
  if (metric !== 'weight_kg') {
    const consent = await hasHealthConsent(supabase, user.id)
    if (!consent.ok) return dbError('consent lookup failed', consent.error, user.id)
    if (!consent.consent) return apiError('api.athleteMetricConsentRequired', 403, { metric })
  }

  if (source === 'activity_observed') {
    const observed = metric === 'max_hr' ? await loadObservedMaxHr(supabase, user.id, asOf) : null
    if (!observed || observed.bpm !== value)
      return apiError('api.athleteMetricSourceNotAllowed', 400)
  }

  const latestBefore = await loadLatestMetrics(supabase, user.id)
  const dob =
    metric === 'max_hr' && !latestBefore.max_hr ? await dateOfBirth(supabase, user.id) : null
  const reference = deviationReference(metric, latestBefore[metric], { dateOfBirth: dob, asOf })
  const decision = decideMetricWrite({ metric, reference, next: value, confirmedDeviation })
  if (decision.decision === 'needs_confirmation') {
    return apiError('api.athleteMetricNeedsConfirmation', 409, {
      metric,
      deviation: decision.deviation,
      reference,
      value,
    })
  }
  // Traceability (design.md): true only when the 10% rule fired and the athlete confirmed.
  const deviated = reference !== null && Math.abs(value - reference) / reference >= 0.1 - 1e-9

  const admin = await createAdminClient()
  const { data: row, error } = await admin
    .from('athlete_metrics')
    .upsert(
      {
        user_id: user.id,
        date,
        metric,
        value,
        source,
        confirmed_deviation: deviated && confirmedDeviation === true,
      },
      { onConflict: 'user_id,date,metric' }
    )
    .select('user_id, date, metric, value, source, confirmed_deviation, created_at, updated_at')
    .single()
  if (error || !row) return dbError('upsert failed', error, user.id)

  const latestAfter = await loadLatestMetrics(supabase, user.id)

  // Keep profiles.weight_kg equal to the latest weight row (design.md data model). A backdated
  // weight leaves it alone. The metric row is already stored, so a failed profile update does not
  // undo it: it is logged and reported as `profileSync: 'failed'` for the client to show a retry.
  let profileSync: 'synced' | 'skipped' | 'failed' = 'skipped'
  if (metric === 'weight_kg' && latestAfter.weight_kg?.date === date) {
    const { error: profileError } = await supabase
      .from('profiles')
      .update({ weight_kg: value })
      .eq('id', user.id)
    if (profileError) {
      console.error('[athlete/metrics] profile weight sync failed', {
        userId: user.id,
        pg: profileError.code ?? null,
      })
      profileSync = 'failed'
    } else profileSync = 'synced'
  }

  // The row just written exists, so the current value is the latest stored row (not an estimate).
  const current = storedValue(latestAfter[metric] ?? (row as AthleteMetricRow))
  console.warn('[athlete/metrics] stored', { userId: user.id, metric, source, profileSync })
  return NextResponse.json({ row, current, profileSync })
}
