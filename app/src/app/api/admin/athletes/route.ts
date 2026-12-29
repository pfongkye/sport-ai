import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/admin/guard'
import { isAdmin } from '@/lib/admin/admins'
import { adminDbError } from '@/lib/admin/errors'
import { parseAthleteActionInput } from '@/lib/admin/validation'
import { DEFAULT_MODELS, ROLE_COLUMNS } from '@/lib/ai/models'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

/** About 100 years: GoTrue has no "forever", `ban_duration: 'none'` lifts the ban. */
const BAN_FOREVER = '876000h'
const CLEARED_ROLE_COLUMNS = Object.fromEntries(Object.values(ROLE_COLUMNS).map((c) => [c, null]))

/**
 * Account actions on one athlete (admin only). Data is never deleted.
 *  - `disable`: bans the auth user. No new sign-in or token refresh, and the proxy stops an existing session
 *    on its next request. An admin account (ADMIN_EMAILS) cannot be disabled, which also covers yourself.
 *  - `enable`: lifts the ban.
 *  - `reset_ai`: removes the athlete's own API key, provider and model choices (what Settings > Remove key
 *    does), so they fall back to the global key and the default models.
 */
export async function POST(request: Request) {
  const a = await requireAdmin()
  if (!a.ok) return a.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return apiError('api.invalidJson', 400)
  }
  const input = parseAthleteActionInput(body)
  if (!input.ok) return apiError('api.adminInvalidInput', 400, { code: 'invalid_input' })

  const admin = await createAdminClient()
  const { data: found, error: findError } = await admin.auth.admin.getUserById(input.userId)
  if (findError || !found?.user) return apiError('api.adminAthleteNotFound', 404, { code: 'not_found' })
  const email = found.user.email ?? null

  if (input.action === 'reset_ai') {
    const reset = { ai_api_key_enc: null, ai_provider: 'openai' as const, ai_model: DEFAULT_MODELS.openai, ...CLEARED_ROLE_COLUMNS }
    const clear = (row: object) => admin.from('user_settings').update(row).eq('user_id', input.userId).select('user_id').maybeSingle()
    // The athlete is back on the app defaults, so admin default models apply to them again.
    let { error } = await clear({ ...reset, ai_model_chosen: false })
    if (error && (error.code === '42703' || error.code === 'PGRST204')) ({ error } = await clear(reset))
    if (error) return adminDbError('ai reset failed', error, 'save')
  } else {
    if (input.action === 'disable' && isAdmin(email)) return apiError('api.adminCannotDisableAdmin', 409, { code: 'is_admin' })
    const { error } = await admin.auth.admin.updateUserById(input.userId, { ban_duration: input.action === 'disable' ? BAN_FOREVER : 'none' })
    if (error) {
      console.error('[admin] account update failed', { status: error.status ?? null, code: error.code ?? null })
      return apiError('api.adminAthleteFailed', 500, { code: 'account_update_failed' })
    }
  }
  console.info('[admin] athlete action', { by: a.admin.email, userId: input.userId, action: input.action })
  return NextResponse.json(
    { userId: input.userId, action: input.action, disabled: input.action === 'disable' ? true : input.action === 'enable' ? false : undefined },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
