import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/admin/guard'
import { parseFeatureInput } from '@/lib/admin/validation'
import { isFeatureInEnv } from '@/lib/features/server'
import { adminDbError } from '@/lib/admin/errors'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

/**
 * Grants or revokes a module for an email (admin only). Writes `feature_access`. An email listed in the
 * FEATURE_*_EMAILS variable keeps the module after a revoke: `viaEnv` in the answer tells the caller.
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
  const input = parseFeatureInput(body)
  if (!input.ok) return apiError('api.adminInvalidInput', 400, { code: 'invalid_input' })

  const admin = await createAdminClient()
  const { error } = input.enabled
    ? await admin.from('feature_access').upsert({ email: input.email, feature: input.feature, granted_by: a.admin.email })
    : await admin.from('feature_access').delete().eq('email', input.email).eq('feature', input.feature)
  if (error) return adminDbError('feature save failed', error, 'save')
  console.info('[admin] feature access changed', { by: a.admin.email, email: input.email, feature: input.feature, enabled: input.enabled })
  return NextResponse.json(
    { email: input.email, feature: input.feature, granted: input.enabled, viaEnv: isFeatureInEnv(input.feature, input.email) },
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
