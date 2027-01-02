/**
 * Delete one athlete's account and everything they stored (spec account-deletion, Req 3).
 *
 * Order, so a failure leaves a usable account and not a half-deleted one with orphaned files:
 *   1 strava          revoke the authorisation at Strava (a failure does not block)
 *   2 webhook_events  delete `strava_webhook_events` of the athlete's Strava id (no foreign key)
 *   3 storage         files in `USER_BUCKETS`, and the images of recipes the athlete owns
 *   3a access_lists   remove the email from `allowed_emails` and `feature_access`
 *   4 auth_user       `auth.admin.deleteUser` (hard delete); the cascade removes every table row
 *   5 check           count rows left per table; logged, never fails the request
 *
 * A step that fails stops the run. Every step can run again, so a retry finishes the job. When the
 * auth user is already gone the request counts as done.
 *
 * Logs carry the user id, step names, statuses, counts, table names and error codes. Never the
 * email, a file name, a Strava id or any value (Req 4.1).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeEmail } from '@/lib/features/server'
import type { DeauthorizeResult } from '@/lib/integrations/strava/deauthorize'
import { log } from '@/lib/log'
import {
  removeOwnedRecipeImages,
  removeUserFiles,
  StorageCleanupError,
} from './storage-cleanup'

export type StepName =
  | 'strava'
  | 'webhook_events'
  | 'storage'
  | 'access_lists'
  | 'auth_user'
  | 'check'

export type StepStatus =
  | 'ok'
  | 'skipped'
  | 'failed'
  | 'revoked'
  | 'not_connected'
  | 'already_gone'
  | 'rows_remain'
  | 'unchecked'

export interface StepResult {
  name: StepName
  status: StepStatus
  /** Error code for a failed step (Strava code, Postgres code or a short word). Never a message. */
  code?: string
  /** Total rows or files handled by the step. */
  count?: number
  /** Per bucket, per table or per list. Only names of buckets, tables and lists. */
  counts?: Record<string, number>
}

export interface DeleteAccountResult {
  /** False when a step stopped the run. Strava failing alone does not make it false. */
  ok: boolean
  failedStep?: StepName
  steps: StepResult[]
}

export interface DeleteAccountDeps {
  /** Service-role client: database, Storage and `auth.admin`. */
  admin: SupabaseClient<never, never, never>
  /** Revokes the Strava authorisation of this user. Must not throw. */
  deauthorize: (userId: string) => Promise<DeauthorizeResult>
  /** Clock, for the audit line. */
  now?: () => Date
}

/**
 * Every table with a row per athlete, and the column that holds the user id. Same list as the
 * migrations: each column is `REFERENCES auth.users(id) ON DELETE CASCADE` (002 to 035).
 * `profiles` is keyed by `id`, `recipes` by `owner_id`. The post-check counts these after step 4.
 * `table-lists.test.ts` compares this list with the migrations, so a new table fails the test
 * until it is added here.
 */
export const USER_TABLES: ReadonlyArray<{ table: string; column: 'id' | 'user_id' | 'owner_id' }> = [
  { table: 'profiles', column: 'id' },
  { table: 'activities', column: 'user_id' },
  { table: 'activity_streams', column: 'user_id' },
  { table: 'activity_notes', column: 'user_id' },
  { table: 'training_plans', column: 'user_id' },
  { table: 'planned_sessions', column: 'user_id' },
  { table: 'coaching_messages', column: 'user_id' },
  { table: 'coach_sessions', column: 'user_id' },
  { table: 'coach_memories', column: 'user_id' },
  { table: 'nutrition_logs', column: 'user_id' },
  { table: 'nutrition_analyses', column: 'user_id' },
  { table: 'user_settings', column: 'user_id' },
  { table: 'strava_connections', column: 'user_id' },
  { table: 'suggested_routes', column: 'user_id' },
  { table: 'recipes', column: 'owner_id' },
  { table: 'recipe_likes', column: 'user_id' },
  { table: 'recipe_suggestions', column: 'user_id' },
  { table: 'user_nutrition_preferences', column: 'user_id' },
  { table: 'recipe_image_generations', column: 'user_id' },
  { table: 'recipe_translation_jobs', column: 'user_id' },
  { table: 'daily_checkins', column: 'user_id' },
  { table: 'weekly_agent_runs', column: 'user_id' },
  { table: 'ai_user_limits', column: 'user_id' },
  { table: 'ai_usage', column: 'user_id' },
  { table: 'health_consents', column: 'user_id' },
  { table: 'athlete_metrics', column: 'user_id' },
  { table: 'region_soreness', column: 'user_id' },
]

/** A step failed. `code` is safe to log and to return. */
class StepFailure extends Error {
  constructor(readonly code: string) {
    super(`step failed: ${code}`)
    this.name = 'StepFailure'
  }
}

interface DbError {
  code?: string | null
}
const dbCode = (e: DbError | null | undefined): string => (e?.code ? String(e.code) : 'db_error')

/** The code of whatever a step threw. Messages are dropped: they can hold paths or values. */
function failureCode(err: unknown): string {
  if (err instanceof StepFailure || err instanceof StorageCleanupError) return err.code
  return 'unexpected'
}

/** Run one step that can fail. */
async function runStep(
  userId: string,
  name: StepName,
  fn: () => Promise<Omit<StepResult, 'name'>>
): Promise<StepResult> {
  let result: StepResult
  try {
    result = { name, ...(await fn()) }
  } catch (err) {
    result = { name, status: 'failed', code: failureCode(err) }
  }
  log(result.status === 'failed' ? 'ERROR' : 'INFO', 'account_delete_step', `account delete: ${name}`, {
    userId,
    step: name,
    status: result.status,
    ...(result.code ? { code: result.code } : {}),
    ...(result.count !== undefined ? { count: result.count } : {}),
    ...(result.counts ? { counts: result.counts } : {}),
  })
  return result
}

/** Step 1 reads the Strava athlete id too: step 2 and the post-check need it. */
async function readAthleteId(
  admin: DeleteAccountDeps['admin'],
  userId: string
): Promise<string | null> {
  const { data, error } = await admin
    .from('strava_connections' as never)
    .select('athlete_id')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw new StepFailure(dbCode(error))
  const id = (data as { athlete_id?: string | null } | null)?.athlete_id
  return id ? String(id) : null
}

/** Is this the answer of `auth.admin.deleteUser` for a user that does not exist? */
function isUserNotFound(error: { status?: number; code?: string; message?: string }): boolean {
  return (
    error.status === 404 ||
    error.code === 'user_not_found' ||
    /user not found|not found/i.test(error.message ?? '')
  )
}

async function countRows(
  admin: DeleteAccountDeps['admin'],
  table: string,
  column: string,
  value: string
): Promise<number> {
  const { count, error } = await admin
    .from(table as never)
    .select('*', { count: 'exact', head: true })
    .eq(column, value)
  if (error || count === null || count === undefined) throw new StepFailure(dbCode(error))
  return count
}

export async function deleteAccount(
  deps: DeleteAccountDeps,
  { userId, email }: { userId: string; email: string | null | undefined }
): Promise<DeleteAccountResult> {
  const { admin } = deps
  const now = deps.now ?? (() => new Date())
  const steps: StepResult[] = []
  let athleteId: string | null = null

  const fail = (step: StepResult): DeleteAccountResult => ({
    ok: false,
    failedStep: step.name,
    steps,
  })

  // 1. Strava. Only a failure to read the connection row stops the run: without the athlete id
  // the webhook events of step 2 could not be found.
  let readFailed = false
  const strava = await runStep(userId, 'strava', async () => {
    try {
      athleteId = await readAthleteId(admin, userId)
    } catch (err) {
      readFailed = true
      throw err
    }
    const out = await deps.deauthorize(userId)
    return out.status === 'failed'
      ? { status: 'failed', code: out.code }
      : { status: out.status }
  })
  steps.push(strava)
  if (readFailed) return fail(strava)

  // 2. Webhook events, keyed by the Strava athlete id.
  const events = await runStep(userId, 'webhook_events', async () => {
    if (!athleteId) return { status: 'skipped', count: 0 }
    const { count, error } = await admin
      .from('strava_webhook_events' as never)
      .delete({ count: 'exact' })
      .eq('owner_id', athleteId)
    if (error) throw new StepFailure(dbCode(error))
    return { status: 'ok', count: count ?? 0 }
  })
  steps.push(events)
  if (events.status === 'failed') return fail(events)

  // 3. Files.
  const storage = await runStep(userId, 'storage', async () => {
    const counts = await removeUserFiles(admin, userId)
    counts['recipe-images'] = await removeOwnedRecipeImages(admin, userId)
    return { status: 'ok', count: Object.values(counts).reduce((a, b) => a + b, 0), counts }
  })
  steps.push(storage)
  if (storage.status === 'failed') return fail(storage)

  // 3a. Access lists, by the email from the session.
  const lists = await runStep(userId, 'access_lists', async () => {
    const address = email ? normalizeEmail(email) : ''
    if (!address) return { status: 'skipped', count: 0 }
    const counts: Record<string, number> = {}
    for (const table of ['allowed_emails', 'feature_access']) {
      const { count, error } = await admin
        .from(table as never)
        .delete({ count: 'exact' })
        .eq('email', address)
      if (error) throw new StepFailure(dbCode(error))
      counts[table] = count ?? 0
    }
    return { status: 'ok', count: counts.allowed_emails + counts.feature_access, counts }
  })
  steps.push(lists)
  if (lists.status === 'failed') return fail(lists)

  // 4. The auth user. The cascade removes every row of USER_TABLES.
  const authUser = await runStep(userId, 'auth_user', async () => {
    const { error } = await admin.auth.admin.deleteUser(userId, false)
    if (!error) return { status: 'ok' }
    if (isUserNotFound(error)) return { status: 'already_gone' }
    throw new StepFailure(error.code ? String(error.code) : `status_${error.status ?? 'unknown'}`)
  })
  steps.push(authUser)
  if (authUser.status === 'failed') return fail(authUser)
  if (authUser.status === 'ok') {
    log('INFO', 'account_deleted', 'account deleted', { userId, deletedAt: now().toISOString() })
  }

  // 5. Check. Never fails the request: the account is gone and the log line is the alert.
  const check = await runStep(userId, 'check', async () => {
    const targets = [...USER_TABLES.map((t) => ({ ...t, value: userId }))]
    if (athleteId) {
      targets.push({ table: 'strava_webhook_events', column: 'owner_id', value: athleteId })
    }
    const remaining: Record<string, number> = {}
    let unchecked = 0
    for (const { table, column, value } of targets) {
      try {
        const n = await countRows(admin, table, column, value)
        if (n > 0) remaining[table] = n
      } catch {
        unchecked++
      }
    }
    const total = Object.values(remaining).reduce((a, b) => a + b, 0)
    if (total > 0) {
      log('ERROR', 'account_delete_rows_remain', 'rows remain after account deletion', {
        userId,
        tables: remaining,
      })
    }
    if (unchecked > 0) {
      log('ERROR', 'account_delete_check_incomplete', 'post-check could not count some tables', {
        userId,
        unchecked,
      })
    }
    const status = total > 0 ? 'rows_remain' : unchecked > 0 ? 'unchecked' : 'ok'
    return { status, count: total, counts: remaining }
  })
  steps.push(check)

  return { ok: true, steps }
}
