import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/admin/guard'
import { adminDbError } from '@/lib/admin/errors'
import { parseLimitInput } from '@/lib/admin/validation'
import { GLOBAL_CAP_KEY, invalidateGlobalCap, readGlobalCap } from '@/lib/ai/usage-limit'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

/**
 * Daily AI request limits (admin only). `{ scope: 'global', cap }` sets the limit for every athlete,
 * `{ scope: 'user', userId, cap }` overrides it for one athlete. `cap: null` clears it (no global limit, or
 * back to the global one for an athlete). `cap: 0` blocks AI.
 */
export async function PUT(request: Request) {
  const a = await requireAdmin()
  if (!a.ok) return a.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return apiError('api.invalidJson', 400)
  }
  const input = parseLimitInput(body)
  if (!input.ok) return apiError('api.adminInvalidInput', 400, { code: 'invalid_input' })

  const admin = await createAdminClient()
  if (input.scope === 'global') {
    const { error } = await admin
      .from('app_settings')
      .upsert({ key: GLOBAL_CAP_KEY, value: { cap: input.cap }, updated_by: a.admin.email, updated_at: new Date().toISOString() })
    if (error) return adminDbError('global limit save failed', error, 'save')
    invalidateGlobalCap()
  } else {
    const { error } =
      input.cap === null
        ? await admin.from('ai_user_limits').delete().eq('user_id', input.userId)
        : await admin
            .from('ai_user_limits')
            .upsert({ user_id: input.userId, daily_cap: input.cap, updated_by: a.admin.email, updated_at: new Date().toISOString() })
    if (error) return adminDbError('user limit save failed', error, 'save')
  }
  console.info('[admin] ai limit changed', { by: a.admin.email, scope: input.scope, userId: input.scope === 'user' ? input.userId : undefined, cap: input.cap })
  const globalCap = await readGlobalCap(true).catch(() => null)
  return NextResponse.json(
    { scope: input.scope, userId: input.scope === 'user' ? input.userId : null, cap: input.cap, globalCap },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
