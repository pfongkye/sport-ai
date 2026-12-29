import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { isAdmin } from '@/lib/admin/admins'

/**
 * Login allow-list (exact emails, case-insensitive).
 *
 * Google OAuth has no per-user allow-list, so access control lives here. Enforced in the OAuth callback
 * (reject + delete the just-created user) AND re-checked in the proxy (removing someone locks out their
 * existing session too).
 *
 * Who may sign in = `ALLOWED_EMAILS` (comma/whitespace separated env variable) UNION the `allowed_emails`
 * table edited in the admin portal (migration 032). The union keeps a deploy that still sets the variable
 * locked down. Rules:
 *  - Both empty: the allow-list is OFF and everyone with a Google login is allowed (local dev, unchanged).
 *  - Emails in `ADMIN_EMAILS` are always allowed, so an admin cannot lock themselves out.
 *  - Table missing (migration 032 not applied): only the env variable counts, as before.
 *  - Table unreadable for another reason: the last snapshot is kept for up to 5 minutes; with none, only
 *    env-listed emails and admins are allowed (fail closed).
 *
 * The table is cached per server instance for 30 seconds, so the proxy does not query on every request.
 */

const TTL_MS = 30_000
const STALE_MS = 5 * 60_000

type Snapshot = { emails: Set<string>; at: number }
let snapshot: Snapshot | null = null
let loadedAt = 0
let inflight: Promise<void> | null = null

export function parseList(raw: string | undefined): Set<string> {
  return new Set(
    (raw ?? '')
      .split(/[,\s]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  )
}

/** Emails listed in the ALLOWED_EMAILS variable. */
export function envAllowedEmails(): Set<string> {
  return parseList(process.env.ALLOWED_EMAILS)
}

async function load(): Promise<void> {
  try {
    const admin = await createAdminClient()
    const { data, error } = await admin.from('allowed_emails').select('email')
    if (!error && data) {
      snapshot = { emails: new Set(data.map((r) => r.email.toLowerCase())), at: Date.now() }
    } else if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
      snapshot = { emails: new Set(), at: Date.now() } // migration 032 not applied: env only
    }
  } catch {
    // keep the previous snapshot
  }
  loadedAt = Date.now()
}

/** Emails in the table, or null when it has never been read and cannot be now. */
async function dbEmails(): Promise<Set<string> | null> {
  if (Date.now() - loadedAt >= TTL_MS) {
    inflight ??= load().finally(() => {
      inflight = null
    })
    await inflight
  }
  if (snapshot && Date.now() - snapshot.at < STALE_MS) return snapshot.emails
  return null
}

/** Forgets the snapshot so the next check reads the table. Called after a portal write. */
export function invalidateAllowList(): void {
  loadedAt = 0
}

/** True when an allow-list is configured (env or table). */
export async function allowListEnabled(): Promise<boolean> {
  const db = await dbEmails()
  return envAllowedEmails().size > 0 || db === null || db.size > 0
}

/**
 * Is this email permitted to use the app?
 * - Admins: always.
 * - No allow-list configured: everyone (true).
 * - Allow-list configured: exact, case-insensitive membership of env or table. A missing email is denied.
 */
export async function isEmailAllowed(email: string | null | undefined): Promise<boolean> {
  if (isAdmin(email)) return true
  const env = envAllowedEmails()
  const db = await dbEmails()
  if (db === null) return !!email && env.has(email.trim().toLowerCase())
  if (env.size === 0 && db.size === 0) return true
  if (!email) return false
  const e = email.trim().toLowerCase()
  return env.has(e) || db.has(e)
}

/** Test helper. */
export function __resetAllowList(): void {
  snapshot = null
  loadedAt = 0
  inflight = null
}
