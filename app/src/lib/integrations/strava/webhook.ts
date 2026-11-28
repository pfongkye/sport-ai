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
import { deleteConnection } from './tokens'
import { STRAVA_NOT_CONNECTED } from './errors'

/** Whole request budget for processing; Strava needs a 200 within 2 s. */
export const PROCESS_BUDGET_MS = 1500
/** Give up on an event after this many failed attempts. */
export const MAX_ATTEMPTS = 5
/** How many older pending events one call tries to drain. */
const DRAIN_LIMIT = 10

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
      await deleteConnection(admin, userId)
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

async function processRow(admin: SupabaseClient<Database>, row: EventRow): Promise<boolean> {
  await events(admin)
    .update({ attempts: row.attempts + 1 })
    .eq('id', row.id)
  try {
    await handleEvent(admin, row)
    await events(admin)
      .update({ processed_at: new Date().toISOString(), last_error: null })
      .eq('id', row.id)
    return true
  } catch (err) {
    console.error('[strava-webhook] processing failed', row.id, err)
    await events(admin)
      .update({ last_error: err instanceof Error ? err.message : String(err) })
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
    const queue: EventRow[] = []
    if (current && !current.processed_at && current.attempts < MAX_ATTEMPTS) queue.push(current)
    const { data } = await events(admin)
      .select('id, owner_id, object_type, object_id, aspect_type, attempts, updates')
      .is('processed_at', null)
      .lt('attempts', MAX_ATTEMPTS)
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
    await Promise.race([work().catch((e) => console.error('[strava-webhook] drain failed', e)), timeout])
  } finally {
    clearTimeout(timer)
  }
}
