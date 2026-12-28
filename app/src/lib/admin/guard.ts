import 'server-only'
import { notFound } from 'next/navigation'
import type { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { apiError } from '@/lib/i18n/api-error'
import { isAdmin } from './admins'

export type AdminUser = { id: string; email: string }

/**
 * API guard. 401 without a session. 404 (not 403) for a signed-in non-admin, so the portal looks
 * like a route that does not exist.
 *   const a = await requireAdmin(); if (!a.ok) return a.response
 */
export async function requireAdmin(): Promise<{ ok: true; admin: AdminUser } | { ok: false; response: NextResponse }> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: await apiError('api.unauthorized', 401) }
  if (!isAdmin(user.email)) return { ok: false, response: await apiError('api.featureUnavailable', 404) }
  return { ok: true, admin: { id: user.id, email: user.email!.trim().toLowerCase() } }
}

/** Page guard: the standard 404 for anyone who is not an admin (including signed-out visitors). */
export async function requireAdminPage(): Promise<AdminUser> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user || !isAdmin(user.email)) notFound()
  return { id: user.id, email: user.email!.trim().toLowerCase() }
}
