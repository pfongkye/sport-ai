import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiError } from '@/lib/i18n/api-error'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { isRegionId } from '@/lib/body/regions'
import { isIsoDate, localDateInTz } from '@/lib/plan/dates'
import { readTzCookie } from '@/lib/plan/request-timezone'
import { resolveAthleteTimeZone } from '@/lib/plan/timezone'

export const runtime = 'nodejs'

type DbError = { code?: string } | null

/** Columns returned to the client. Listed so a later column cannot leak in. */
const COLUMNS = 'id, local_date, region, value, created_at, updated_at'

async function today(): Promise<string> {
  const tz = resolveAthleteTimeZone({ cookieTz: await readTzCookie() })
  return localDateInTz(new Date(), tz)
}

/**
 * Logs the Postgres code only (never the message: a check-violation message contains the row, so
 * the value) and answers with a localized error. A missing table (migration 037 not applied) gets
 * its own key.
 */
async function dbError(label: string, error: DbError, userId: string): Promise<NextResponse> {
  const code = error?.code ?? null
  console.error(`[body/soreness] ${label}`, { userId, pg: code })
  const missing = code === '42P01' || code === 'PGRST205'
  return missing
    ? apiError('api.bodySorenessMigrationMissing', 500, { code: 'db_migration_missing' })
    : apiError('api.bodySorenessFailed', 500)
}

/** Active `health_data` consent (Req 7.1). */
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

/**
 * GET /api/body/soreness?from=YYYY-MM-DD&to=YYYY-MM-DD
 * 200 `{ ratings: [{ id, local_date, region, value, created_at, updated_at }] }`, newest date first
 * then region. `from` and `to` are optional and inclusive. Read with the signed-in client (RLS)
 * and an explicit user filter. 400 bad date | 401 | 500.
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = new URL(request.url).searchParams
  const from = params.get('from')
  const to = params.get('to')
  if ((from !== null && !isIsoDate(from)) || (to !== null && !isIsoDate(to))) {
    return apiError('api.bodySorenessInvalid', 400)
  }

  let q = supabase.from('region_soreness').select(COLUMNS).eq('user_id', user.id)
  if (from) q = q.gte('local_date', from)
  if (to) q = q.lte('local_date', to)
  const { data, error } = await q
    .order('local_date', { ascending: false })
    .order('region', { ascending: true })
  if (error) return dbError('read failed', error, user.id)
  return NextResponse.json({ ratings: data ?? [] })
}

// `user_id` or any other key in the body is dropped by Zod: the session user is always used.
const bodySchema = z.object({
  region: z.string().refine(isRegionId),
  localDate: z.string().refine(isIsoDate),
  value: z.number().int().min(0).max(10),
})

/**
 * POST or PUT /api/body/soreness
 * Body `{ region, localDate, value }`: a region id from `lib/body/regions.ts`, the athlete's local
 * day, a whole number 0 to 10. One rating per region and day: a second write replaces the value.
 * 200 `{ rating }` | 400 invalid JSON, body or a date after the athlete's today | 401 | 403 no active
 * health_data consent | 500.
 * The row is written with the service role (037 grants the athlete no INSERT/UPDATE). `user_id` is
 * the session user. The trigger `region_soreness_require_consent` is the backstop for the consent check.
 */
async function write(request: Request) {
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
  if (!parsed.success) return apiError('api.bodySorenessInvalid', 400)
  const { region, localDate, value } = parsed.data

  if (localDate > (await today())) return apiError('api.bodySorenessFutureDate', 400)

  const consent = await hasHealthConsent(supabase, user.id)
  if (!consent.ok) return dbError('consent lookup failed', consent.error, user.id)
  if (!consent.consent) return apiError('api.bodySorenessConsentRequired', 403)

  const admin = await createAdminClient()
  const { data: row, error } = await admin
    .from('region_soreness')
    .upsert(
      { user_id: user.id, local_date: localDate, region, value },
      { onConflict: 'user_id,region,local_date' }
    )
    .select(COLUMNS)
    .single()
  if (error || !row) return dbError('upsert failed', error, user.id)

  console.warn('[body/soreness] stored', { userId: user.id })
  return NextResponse.json({ rating: row })
}

export const POST = write
export const PUT = write

const idSchema = z.string().uuid()

/**
 * DELETE /api/body/soreness?id=<uuid>  or  ?region=<region id>&localDate=YYYY-MM-DD
 * Deletes one rating of the signed-in athlete, with the signed-in client (RLS lets the owner delete).
 * 200 `{ deleted: 1 }` | 400 neither form, or a malformed id or date | 401 | 404 unknown region id, or
 * no rating of this athlete matches (another athlete's id gives the same 404) | 500.
 */
export async function DELETE(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = new URL(request.url).searchParams
  const id = params.get('id')
  const region = params.get('region')
  const localDate = params.get('localDate')

  let q = supabase.from('region_soreness').delete().eq('user_id', user.id)
  if (id !== null) {
    if (!idSchema.safeParse(id).success) return apiError('api.bodySorenessNotFound', 404)
    q = q.eq('id', id)
  } else if (region !== null && localDate !== null) {
    if (!isRegionId(region)) return apiError('api.bodySorenessNotFound', 404)
    if (!isIsoDate(localDate)) return apiError('api.bodySorenessInvalid', 400)
    q = q.eq('region', region).eq('local_date', localDate)
  } else {
    return apiError('api.bodySorenessInvalid', 400)
  }

  const { data, error } = await q.select('id')
  if (error) return dbError('delete failed', error, user.id)
  if (!data || data.length === 0) return apiError('api.bodySorenessNotFound', 404)
  console.warn('[body/soreness] deleted', { userId: user.id, count: data.length })
  return NextResponse.json({ deleted: data.length })
}
