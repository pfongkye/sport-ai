/**
 * Strava webhook (push subscription) logic.
 *
 * Cloud Run only allocates CPU while a request is being served, so work done
 * AFTER the response is sent is unsafe (the instance may be frozen mid-import).
 * Trade-off: instead of "respond 200, then process", we
 *   1. persist the event in `strava_webhook_events` (idempotent, unique key),
 *   2. process it INSIDE the request, racing a ~1.5 s budget (Strava requires a
 *      200 within 2 s),
 *   3. leave anything unfinished pending; the next webhook call drains it.
 * Imports dedup on external_id, so a retry of a half-finished event is safe.
 * Trade-off: a pending event waits for the next webhook call (no cron), and a
 * slow import is retried rather than lost.
 */

import { timingSafeEqual, createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { importStravaActivities } from './sync'
import { deleteConnection, getValidAccessToken } from './tokens'
import { getAuthenticatedAthlete, STRAVA_UNAUTHORIZED } from './client'
import { STRAVA_NOT_CONNECTED } from './errors'

/** Whole request budget for processing; Strava needs a 200 within 2 s. */
export const PROCESS_BUDGET_MS = 1500
/** Give up on an event after this many failed attempts. */
export const MAX_ATTEMPTS = 5
/** How many older pending events one call tries to drain. */
const DRAIN_LIMIT = 10
/** A row being processed is claimed for this long; other calls skip it meanwhile. */
export const CLAIM_MS = 30_000
/** Processed rows older than this are purged (opportunistically, on webhook calls). */
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000

export interface StravaWebhookEvent {
  object_type: string
  object_id: number
  aspect_type: string
  owner_id: number
  subscription_id: number
  event_time: number
  updates: Record<string, unknown>
}

interface EventRow {
  id: number
  owner_id: number
  object_type: string
  object_id: number
  aspect_type: string
  attempts: number
  updates: Record<string, unknown> | null
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v)

/** Validate the POST body. Returns null when malformed. */
export function parseWebhookEvent(body: unknown): StravaWebhookEvent | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const b = body as Record<string, unknown>
  if (typeof b.object_type !== 'string' || !b.object_type) return null
  if (typeof b.aspect_type !== 'string' || !b.aspect_type) return null
  if (!isInt(b.object_id) || !isInt(b.owner_id) || !isInt(b.subscription_id)) return null
  if (!isInt(b.event_time)) return null
  let updates: Record<string, unknown> = {}
  if (b.updates !== undefined && b.updates !== null) {
    if (typeof b.updates !== 'object' || Array.isArray(b.updates)) return null
    updates = b.updates as Record<string, unknown>
  }
  return {
    object_type: b.object_type,
    object_id: b.object_id,
    aspect_type: b.aspect_type,
    owner_id: b.owner_id,
    subscription_id: b.subscription_id,
    event_time: b.event_time,
    updates,
  }
}

/** Constant-time string comparison (hash first so lengths always match). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

// The new table is not in the generated Database types; use an untyped client for it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = SupabaseClient<any>
const events = (admin: SupabaseClient<Database>) =>
  (admin as unknown as AnyClient).from('strava_webhook_events')

/** Is there a stored connection for this Strava athlete id? Used to avoid storing noise. */
export async function isKnownAthlete(
  admin: SupabaseClient<Database>,
  ownerId: number
): Promise<boolean> {
  const { data, error } = await admin
    .from('strava_connections')
    .select('user_id')
    .eq('athlete_id', String(ownerId))
    .maybeSingle()
  if (error) throw new Error(`Failed to look up Strava athlete: ${error.message}`)
  return !!data
}

/** Best-effort delete of processed rows older than RETENTION_MS. Never throws. */
async function purgeOld(admin: SupabaseClient<Database>): Promise<void> {
  try {
    const cutoff = new Date(Date.now() - RETENTION_MS).toISOString()
    await events(admin).delete().lt('processed_at', cutoff)
  } catch (err) {
    console.error('[strava-webhook] purge failed', err)
  }
}

/**
 * Deauthorization events are unsigned, so before deleting we ask Strava whether the
 * stored token is really revoked: a 401 on /athlete, or a refused refresh, means yes.
 * Any other outcome (token still works, 5xx, network) means "do not delete": a
 * transient error is thrown so the event is retried.
 */
async function isRevokedAtStrava(
  admin: SupabaseClient<Database>,
  userId: string
): Promise<boolean> {
  try {
    const token = await getValidAccessToken(admin, userId)
    await getAuthenticatedAthlete(token)
    return false
  } catch (err) {
    const msg = err instanceof Error ? err.message : ''
    if (msg === STRAVA_UNAUTHORIZED || /token refresh failed \((400|401)\)/.test(msg)) return true
    if (msg === STRAVA_NOT_CONNECTED) return false
    throw err
  }
}

/** Store the event once (retries of the same event are ignored). Returns the row. */
export async function recordEvent(
  admin: SupabaseClient<Database>,
  ev: StravaWebhookEvent
): Promise<EventRow> {
  const { error } = await events(admin).upsert(
    {
      owner_id: ev.owner_id,
      object_type: ev.object_type,
      object_id: ev.object_id,
      aspect_type: ev.aspect_type,
      event_time: ev.event_time,
      subscription_id: ev.subscription_id,
      updates: ev.updates,
    },
    {
      onConflict: 'owner_id,object_type,object_id,aspect_type,event_time',
      ignoreDuplicates: true,
    }
  )
  if (error) throw new Error(`Failed to store Strava webhook event: ${error.message}`)

  const { data, error: selErr } = await events(admin)
    .select('id, owner_id, object_type, object_id, aspect_type, attempts, updates, processed_at')
    .eq('owner_id', ev.owner_id)
    .eq('object_type', ev.object_type)
    .eq('object_id', ev.object_id)
    .eq('aspect_type', ev.aspect_type)
    .eq('event_time', ev.event_time)
    .single()
  if (selErr || !data) {
    throw new Error(`Failed to read Strava webhook event: ${selErr?.message}`)
  }
  return data as EventRow & { processed_at: string | null }
}

/** Handle one stored event. Throws on a failure worth retrying. */
async function handleEvent(admin: SupabaseClient<Database>, row: EventRow): Promise<void> {
  const isActivity = row.object_type === 'activity'
  const isAthlete = row.object_type === 'athlete'
  if (!isActivity && !isAthlete) return // other object types: ignored
  if (isActivity && row.aspect_type === 'delete') return // we keep imported activities
  if (isActivity && row.aspect_type !== 'create' && row.aspect_type !== 'update') return

  const { data: conn, error } = await admin
    .from('strava_connections')
    .select('user_id')
    .eq('athlete_id', String(row.owner_id))
    .maybeSingle()
  if (error) throw new Error(`Failed to look up Strava athlete: ${error.message}`)
  if (!conn) return // unknown athlete (or a connection saved without athlete_id): ignored
  const userId = (conn as { user_id: string }).user_id

  if (isAthlete) {
    if (String(row.updates?.authorized) === 'false') {
      // Same removal as POST /api/integrations/strava/disconnect. Activities stay.
      // Only when Strava confirms the token is revoked (the event itself is forgeable).
      if (await isRevokedAtStrava(admin, userId)) await deleteConnection(admin, userId)
      else console.error('[strava-webhook] deauthorization ignored: token still valid', row.id)
    }
    return
  }

  try {
    // Create and update both go through the import; it skips activities already stored.
    const result = await importStravaActivities(admin, userId, {
      activityIds: [row.object_id],
      limit: 1,
      withStreams: true,
    })
    if (result.rateLimited) throw new Error('STRAVA_RATE_LIMITED')
    const failed = result.details.find((d) => d.status === 'error')
    if (failed) throw new Error(failed.message || 'Strava import failed')
  } catch (err) {
    // Athlete disconnected in the meantime: nothing to import, do not retry.
    if (err instanceof Error && err.message === STRAVA_NOT_CONNECTED) return
    throw err
  }
}

/** Atomically claim a pending row so two calls do not process it at once. */
async function claimRow(admin: SupabaseClient<Database>, row: EventRow): Promise<boolean> {
  const now = Date.now()
  const { data } = await events(admin)
    .update({ claim_until: now + CLAIM_MS })
    .eq('id', row.id)
    .is('processed_at', null)
    .lt('claim_until', now)
    .select('id')
  return Array.isArray(data) && data.length > 0
}

/**
 * Attempts count real failures only. A run cut off by the time budget keeps its claim
 * (so the next call does not duplicate it) and is retried after CLAIM_MS without
 * using up an attempt.
 */
async function processRow(admin: SupabaseClient<Database>, row: EventRow): Promise<boolean> {
  if (!(await claimRow(admin, row))) return false
  try {
    await handleEvent(admin, row)
    await events(admin)
      .update({ processed_at: new Date().toISOString(), last_error: null })
      .eq('id', row.id)
    return true
  } catch (err) {
    const attempts = row.attempts + 1
    console.error('[strava-webhook] processing failed', row.id, err)
    if (attempts >= MAX_ATTEMPTS) {
      console.error('[strava-webhook] giving up on event after max attempts', row.id)
    }
    await events(admin)
      .update({
        attempts,
        claim_until: 0,
        last_error: err instanceof Error ? err.message : String(err),
      })
      .eq('id', row.id)
    return false
  }
}

/**
 * Process the new event first, then older pending ones, until the budget runs
 * out. Whatever does not finish stays pending for the next call.
 */
export async function processPending(
  admin: SupabaseClient<Database>,
  current: (EventRow & { processed_at?: string | null }) | null,
  budgetMs: number = PROCESS_BUDGET_MS
): Promise<void> {
  const deadline = Date.now() + budgetMs
  const work = async () => {
    await purgeOld(admin)
    const queue: EventRow[] = []
    if (current && !current.processed_at && current.attempts < MAX_ATTEMPTS) queue.push(current)
    const { data } = await events(admin)
      .select('id, owner_id, object_type, object_id, aspect_type, attempts, updates')
      .is('processed_at', null)
      .lt('attempts', MAX_ATTEMPTS)
      .lt('claim_until', Date.now())
      .order('received_at', { ascending: true })
      .limit(DRAIN_LIMIT)
    for (const r of (data as EventRow[] | null) ?? []) {
      if (!queue.some((q) => q.id === r.id)) queue.push(r)
    }
    for (const row of queue) {
      if (Date.now() >= deadline) return
      await processRow(admin, row)
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, budgetMs)
  })
  try {
    // Errors are recorded per row; a rejected `work` must not fail the 200 response.
    await Promise.race([
      work().catch((e) => console.error('[strava-webhook] drain failed', e)),
      timeout,
    ])
  } finally {
    clearTimeout(timer)
  }
}
