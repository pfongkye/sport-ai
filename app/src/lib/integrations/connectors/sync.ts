/**
 * List and import connector activities (Garmin, COROS). Both deliver FIT files: the file goes
 * through the FIT parser and the shared insert path, with `source` and `external_id` set to the
 * connector (`garmin_<id>`), so a second import of the same activity is a duplicate skip.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { parseFit } from '@/lib/importers/fit'
import { insertNormalizedActivity } from '@/lib/activities/insert-normalized'
import { getSession, markSynced } from './tokens'
import { CONNECTOR_RATE_LIMITED, CONNECTOR_UNAUTHORIZED, type ConnectorProvider, type RemoteActivity } from './types'

/** At most this many activities per import call (each is a file download plus a parse). */
export const MAX_IMPORT_BATCH = 25
const INTER_REQUEST_DELAY_MS = 300
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function connectorExternalId(provider: ConnectorProvider, id: string): string {
  return `${provider.id}_${id}`
}

export interface ConnectorActivityItem extends RemoteActivity {
  alreadyImported: boolean
}

export interface ConnectorImportResult {
  imported: number
  skipped: number
  failed: number
  rateLimited: boolean
  details: { id: string; name: string; status: 'created' | 'duplicate' | 'error'; message?: string }[]
}

/** Recent activities, each flagged when this athlete already has it. */
export async function listConnectorActivities(
  admin: SupabaseClient<Database>,
  userId: string,
  provider: ConnectorProvider,
  opts: { limit?: number } = {}
): Promise<ConnectorActivityItem[]> {
  const limit = Math.min(opts.limit ?? 30, 100)
  const session = await getSession(admin, userId, provider)
  const activities = (await provider.listActivities(session, { limit })).slice(0, limit)
  if (!activities.length) return []

  const { data: existing } = await admin
    .from('activities')
    .select('external_id')
    .eq('user_id', userId)
    .in('external_id', activities.map((a) => connectorExternalId(provider, a.id)))
  const have = new Set((existing ?? []).map((r) => r.external_id as string))
  return activities.map((a) => ({ ...a, alreadyImported: have.has(connectorExternalId(provider, a.id)) }))
}

/**
 * Import the given activity ids, or the most recent `limit` when no ids are given. Per-item errors
 * are collected; a revoked token (401) aborts, a rate limit (429) stops and marks the rest skipped.
 */
export async function importConnectorActivities(
  admin: SupabaseClient<Database>,
  userId: string,
  provider: ConnectorProvider,
  opts: { activityIds?: string[]; limit?: number } = {}
): Promise<ConnectorImportResult> {
  const session = await getSession(admin, userId, provider)
  const wanted = opts.activityIds?.length ? new Set(opts.activityIds.slice(0, MAX_IMPORT_BATCH)) : null
  const limit = wanted ? 100 : Math.min(opts.limit ?? 10, MAX_IMPORT_BATCH)
  let targets = await provider.listActivities(session, { limit })
  if (wanted) targets = targets.filter((a) => wanted.has(a.id))

  const result: ConnectorImportResult = { imported: 0, skipped: 0, failed: 0, rateLimited: false, details: [] }

  for (let i = 0; i < targets.length; i++) {
    const a = targets[i]
    try {
      const externalId = connectorExternalId(provider, a.id)
      const { data: dup } = await admin
        .from('activities')
        .select('id')
        .eq('user_id', userId)
        .eq('external_id', externalId)
        .maybeSingle()
      if (dup) {
        result.skipped++
        result.details.push({ id: a.id, name: a.name, status: 'duplicate' })
        continue
      }

      const buffer = await provider.downloadFile(session, a)
      const parsed = await parseFit(buffer)
      const normalized = { ...parsed, source: provider.id, externalId }
      const res = await insertNormalizedActivity(admin, userId, normalized, {
        buffer,
        filename: `${provider.id}-${a.id}.fit`,
        contentType: 'application/octet-stream',
      })
      if (res.status === 'created') result.imported++
      else if (res.status === 'duplicate') result.skipped++
      else result.failed++
      result.details.push({ id: a.id, name: a.name, status: res.status, message: res.message })
      await sleep(INTER_REQUEST_DELAY_MS)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'import failed'
      if (msg === CONNECTOR_UNAUTHORIZED) throw err
      if (msg === CONNECTOR_RATE_LIMITED) {
        result.rateLimited = true
        result.skipped += targets.length - i
        break
      }
      result.failed++
      result.details.push({ id: a.id, name: a.name, status: 'error', message: msg })
    }
  }

  if (result.imported > 0) await markSynced(admin, userId, provider.id)
  return result
}
