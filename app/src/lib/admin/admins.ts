import 'server-only'

/**
 * Portal admins (server only).
 *
 *   ADMIN_EMAILS="a@example.com, b@example.com"
 *
 * Same format as ALLOWED_EMAILS: comma or whitespace separated, exact, case-insensitive. FAIL CLOSED:
 * unset or empty means nobody is an admin. Read on every call, so a redeploy with new values applies at once.
 * The email comes from `supabase.auth.getUser()` (verified by the auth server), never from a cookie or header.
 */
export function adminEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? '')
      .split(/[,\s]+/)
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean)
  )
}

export function isAdmin(email: string | null | undefined): boolean {
  if (!email) return false
  return adminEmails().has(email.trim().toLowerCase())
}
