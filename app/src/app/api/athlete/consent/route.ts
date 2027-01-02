import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError } from '@/lib/i18n/api-error'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { HEALTH_CONSENT_VERSION, METRICS_DELETED_ON_WITHDRAWAL } from '@/lib/athlete/consent'
import { scrubStoredMaxHr } from '@/lib/plan/scrub-max-hr'
import type { HealthConsent, HealthConsentKind } from '@/types/database'

export const runtime = 'nodejs'

type DbError = { code?: string } | null

const COLUMNS = 'id, user_id, kind, version, granted_at, withdrawn_at'

const bodySchema = z
  .object({
    kind: z.enum(['health_data', 'ai_share']),
    action: z.enum(['grant', 'withdraw']),
  })
  .strict()

/** Logs the Postgres code only (Req 7.6) and answers with a localized error. */
async function dbError(label: string, error: DbError, userId: string): Promise<NextResponse> {
  const code = error?.code ?? null
  console.error(`[athlete/consent] ${label}`, { userId, pg: code })
  const missing = code === '42P01' || code === 'PGRST205'
  return missing
    ? apiError('api.athleteMetricsMigrationMissing', 500, { code: 'db_migration_missing' })
    : apiError('api.athleteConsentFailed', 500)
}

type Admin = Awaited<ReturnType<typeof createAdminClient>>

async function activeConsent(
  admin: Admin,
  userId: string,
  kind: HealthConsentKind
): Promise<{ row: HealthConsent | null; error: DbError }> {
  const { data, error } = await admin
    .from('health_consents')
    .select(COLUMNS)
    .eq('user_id', userId)
    .eq('kind', kind)
    .is('withdrawn_at', null)
    .limit(1)
  return { row: (data?.[0] as HealthConsent | undefined) ?? null, error }
}

/**
 * POST /api/athlete/consent
 * Body `{ kind: 'health_data' | 'ai_share', action: 'grant' | 'withdraw' }`. The user is the session
 * user; the rows are written with the service role (035 grants the athlete SELECT only).
 *
 * grant    200 `{ consent, created }`. Inserts a row with `HEALTH_CONSENT_VERSION`. When a consent of
 *          that kind is already active, that row is returned with `created: false`.
 * withdraw 200 `{ withdrawn, deletedMetrics, deletedSoreness }`. Sets `withdrawn_at` on the active row (`withdrawn:
 *          false` when none was active). For `health_data` it first deletes the athlete's metric rows
 *          and every `region_soreness` row, which were stored under that consent (GDPR Art. 7(3),
 *          17(1)(b)). Both kinds then remove the stored max HR from old plan text and recaps
 *          (`scrubStoredMaxHr`). Delete first, then withdraw: when the delete fails the consent stays
 *          active and the athlete can retry. Consent rows are never deleted.
 * 400 invalid body | 401 | 500. Logs carry ids and counts only (Req 7.6).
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
  if (!parsed.success) return apiError('api.athleteConsentInvalid', 400)
  const { kind, action } = parsed.data

  const admin = await createAdminClient()

  if (action === 'grant') {
    const existing = await activeConsent(admin, user.id, kind)
    if (existing.error) return dbError('consent lookup failed', existing.error, user.id)
    if (existing.row) return NextResponse.json({ consent: existing.row, created: false })

    const { data, error } = await admin
      .from('health_consents')
      .insert({ user_id: user.id, kind, version: HEALTH_CONSENT_VERSION })
      .select(COLUMNS)
      .single()
    if (error?.code === '23505') {
      // A parallel request granted it first: the partial unique index allows one active row.
      const again = await activeConsent(admin, user.id, kind)
      if (again.row) return NextResponse.json({ consent: again.row, created: false })
      return dbError('consent insert failed', error, user.id)
    }
    if (error || !data) return dbError('consent insert failed', error, user.id)
    console.warn('[athlete/consent] granted', { userId: user.id, kind })
    return NextResponse.json({ consent: data, created: true })
  }

  let deletedMetrics = 0
  let deletedSoreness = 0
  if (kind === 'health_data') {
    const { data, error } = await admin
      .from('athlete_metrics')
      .delete()
      .eq('user_id', user.id)
      .in('metric', [...METRICS_DELETED_ON_WITHDRAWAL])
      .select('metric')
    if (error) return dbError('metrics delete failed', error, user.id)
    deletedMetrics = data?.length ?? 0

    const soreness = await admin.from('region_soreness').delete().eq('user_id', user.id).select('id')
    if (soreness.error) return dbError('soreness delete failed', soreness.error, user.id)
    deletedSoreness = soreness.data?.length ?? 0
  }

  // Either withdrawal ends the use of the stored max HR outside the athlete's own screen: remove it
  // from old plan text and recap snapshots. Before the withdrawal, so a failure leaves the consent
  // active and the athlete can retry.
  const scrub = await scrubStoredMaxHr(admin, user.id)
  if (!scrub.ok) return dbError('max HR scrub failed', { code: scrub.code ?? undefined }, user.id)

  const { data: updated, error } = await admin
    .from('health_consents')
    .update({ withdrawn_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .eq('kind', kind)
    .is('withdrawn_at', null)
    .select('id')
  if (error) return dbError('consent withdraw failed', error, user.id)
  const withdrawn = (updated?.length ?? 0) > 0
  console.warn('[athlete/consent] withdrawn', { userId: user.id, kind, withdrawn, deletedMetrics, deletedSoreness })
  return NextResponse.json({ withdrawn, deletedMetrics, deletedSoreness })
}
