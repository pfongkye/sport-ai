import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { isAdmin } from '@/lib/admin/admins'

/**
 * Login allow-list (exact emails, case-insensitive), stored in the `allowed_emails` table (migration 032)
 * and edited in the admin portal. There is no environment variable for it.
 *
 * Google OAuth has no per-user allow-list, so access control lives here. Enforced in the OAuth callback
 * (reject + delete the just-created user) AND re-checked in the proxy (removing someone locks out their
 * existing session too).
 *
 * Rules:
 *  - Table empty: the allow-list is OFF and everyone with a Google login is allowed (local dev, a fresh
 *    install). Add one email in the portal to turn it on.
 *  - Emails in `ADMIN_EMAILS` are always allowed, so an admin cannot lock themselves out.
 *  - Table missing (migration 032 not applied): the list is OFF, as it was before the table existed.
 *  - Table unreadable for another reason: the last snapshot is kept for up to 5 minutes. With none, only
 *    admins are allowed (fail closed).
 *
 * The table is cached per server instance for 30 seconds, so the proxy does not query on every request.
 */

const TTL_MS = 30_000
const STALE_MS = 5 * 60_000

type Snapshot = { emails: Set<string>; at: number }
let snapshot: Snapshot | null = null
let loadedAt = 0
let inflight: Promise<void> | null = null

async function load(): Promise<void> {
  try {
    const admin = await createAdminClient()
    const { data, error } = await admin.from('allowed_emails').select('email')
    if (!error && data) {
      snapshot = { emails: new Set(data.map((r) => r.email.toLowerCase())), at: Date.now() }
    } else if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
      snapshot = { emails: new Set(), at: Date.now() } // migration 032 not applied: list off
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

/** True when the allow-list is on: at least one email is saved (or the table cannot be read). */
export async function allowListEnabled(): Promise<boolean> {
  const db = await dbEmails()
  return db === null || db.size > 0
}

/**
 * Is this email permitted to use the app?
 * - Admins: always.
 * - Allow-list off (no saved email): everyone (true).
 * - Allow-list on: exact, case-insensitive membership. A missing email is denied.
 */
export async function isEmailAllowed(email: string | null | undefined): Promise<boolean> {
  if (isAdmin(email)) return true
  const db = await dbEmails()
  if (db === null) return false
  if (db.size === 0) return true
  if (!email) return false
  return db.has(email.trim().toLowerCase())
}

/** Test helper. */
export function __resetAllowList(): void {
  snapshot = null
  loadedAt = 0
  inflight = null
}
