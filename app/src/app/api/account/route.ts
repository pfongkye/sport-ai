import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'
import { isAdmin } from '@/lib/admin/admins'
import { deleteAccount } from '@/lib/account/delete-account'
import { deauthorizeStrava } from '@/lib/integrations/strava/deauthorize'
import { apiError } from '@/lib/i18n/api-error'
import { log } from '@/lib/log'
import { SUPABASE_STORAGE_KEY } from '@/lib/supabase/config'
import { createAdminClient, createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'

/** The session must come from a sign-in less than this long ago (Req 2.6). */
export const RECENT_SIGN_IN_MS = 10 * 60 * 1000

/** Confirmation words, compared case-insensitively: English and French (Req 2.5). */
const CONFIRM_WORDS = ['DELETE', 'SUPPRIMER']

/**
 * DELETE /api/account
 * Body: { confirm: 'DELETE' | 'SUPPRIMER' }  (case-insensitive)
 * Deletes the signed-in athlete's account and all their data (lib/account/delete-account.ts).
 * The user id and the email come from the session, never from the request.
 *
 *   401 { error: 'Unauthorized' }                  no session
 *   401 api.accountReauthRequired (reason: 'reauth_required')   last sign-in older than 10 minutes
 *   400 api.accountConfirmMismatch                 `confirm` is not one of the words, or no JSON body
 *   409 api.accountAdminCannotDelete               email in ADMIN_EMAILS
 *   500 api.accountDeleteFailed (step)             a step failed; retry finishes the job
 *   200 { deleted: true, steps }                   done, or the auth user was already gone
 *
 * On 200 the session is signed out and the auth cookies are cleared.
 */
export async function DELETE(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Missing or unreadable last_sign_in_at counts as not recent: fail closed.
  const lastSignIn = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : NaN
  if (!Number.isFinite(lastSignIn) || Date.now() - lastSignIn > RECENT_SIGN_IN_MS) {
    return apiError('api.accountReauthRequired', 401, { reason: 'reauth_required' })
  }

  let confirm: unknown
  try {
    confirm = ((await request.json()) as { confirm?: unknown } | null)?.confirm
  } catch {
    confirm = undefined
  }
  if (typeof confirm !== 'string' || !CONFIRM_WORDS.includes(confirm.trim().toUpperCase())) {
    return apiError('api.accountConfirmMismatch', 400)
  }

  if (isAdmin(user.email)) return apiError('api.accountAdminCannotDelete', 409)

  let result
  try {
    const admin = await createAdminClient()
    result = await deleteAccount(
      { admin: admin as never, deauthorize: (id) => deauthorizeStrava(admin, id) },
      { userId: user.id, email: user.email }
    )
  } catch {
    log('ERROR', 'account_delete_failed', 'account delete: setup failed', {
      userId: user.id,
      step: 'setup',
    })
    return apiError('api.accountDeleteFailed', 500, { step: 'setup' })
  }
  if (!result.ok) {
    return apiError('api.accountDeleteFailed', 500, { step: result.failedStep })
  }

  // The auth user is gone: end the session here and expire every auth cookie. `local` scope removes
  // the session without calling GoTrue, which no longer knows this user.
  try {
    await supabase.auth.signOut({ scope: 'local' })
  } catch {
    // Cookies are expired below either way.
  }
  // Expire through the same cookie store the Supabase client used: a Set-Cookie added to the response
  // object alone is replaced by the store's own (empty, no Max-Age) one.
  const store = await cookies()
  for (const { name } of store.getAll()) {
    if (name.startsWith(SUPABASE_STORAGE_KEY)) store.set(name, '', { path: '/', maxAge: 0 })
  }
  return NextResponse.json(
    { deleted: true, steps: result.steps },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
