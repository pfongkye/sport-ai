import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/admin/guard'
import { adminDbError } from '@/lib/admin/errors'
import { allowListView } from '@/lib/admin/data'
import { parseAllowedEmailInput } from '@/lib/admin/validation'
import { invalidateAllowList } from '@/lib/auth/allow-list'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

/**
 * Login allow-list (admin only). Adds or removes an email in `allowed_emails`. Emails from the
 * ALLOWED_EMAILS variable are not editable here. Removing an email ends that athlete's session at their
 * next page request (within 30 seconds on every instance).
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
  const input = parseAllowedEmailInput(body)
  if (!input.ok) return apiError('api.adminInvalidInput', 400, { code: 'invalid_input' })

  const admin = await createAdminClient()
  const { error } = input.allowed
    ? await admin.from('allowed_emails').upsert({ email: input.email, added_by: a.admin.email })
    : await admin.from('allowed_emails').delete().eq('email', input.email)
  if (error) return adminDbError('allow-list save failed', error, 'save')
  invalidateAllowList()
  console.info('[admin] allow-list changed', { by: a.admin.email, email: input.email, allowed: input.allowed })
  return NextResponse.json(await allowListView(), { headers: { 'Cache-Control': 'no-store' } })
}
