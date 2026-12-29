import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/admin/guard'
import { adminDbError } from '@/lib/admin/errors'
import { DEFAULT_MODELS_KEY, invalidateDefaultModels, sanitizeDefaultModels } from '@/lib/ai/default-models'
import { parseDefaultModelsInput } from '@/lib/ai/settings-validation'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

/**
 * Default models per provider and role (admin only). Replaces the saved defaults of ONE provider and keeps
 * the others. An empty `models` object removes that provider's defaults.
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
  const input = parseDefaultModelsInput(body)
  if (!input.ok) {
    return input.error === 'provider'
      ? apiError('api.aiInvalidProvider', 400, { code: 'invalid_provider' })
      : apiError('api.adminInvalidModel', 400, { code: 'invalid_model' })
  }

  const admin = await createAdminClient()
  const { data: current, error: readError } = await admin.from('app_settings').select('value').eq('key', DEFAULT_MODELS_KEY).maybeSingle()
  if (readError) return adminDbError('default models read failed', readError, 'save')
  const next = sanitizeDefaultModels(current?.value)
  if (Object.keys(input.models).length) next[input.provider] = input.models
  else delete next[input.provider]

  const { error } = await admin
    .from('app_settings')
    .upsert({ key: DEFAULT_MODELS_KEY, value: next, updated_by: a.admin.email, updated_at: new Date().toISOString() })
  if (error) return adminDbError('default models save failed', error, 'save')
  invalidateDefaultModels()
  console.info('[admin] default models changed', { by: a.admin.email, provider: input.provider, keys: Object.keys(input.models) })
  return NextResponse.json({ defaults: next }, { headers: { 'Cache-Control': 'no-store' } })
}
