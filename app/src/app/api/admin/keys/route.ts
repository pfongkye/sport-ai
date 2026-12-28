import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/admin/guard'
import { globalKeys } from '@/lib/admin/data'
import { parseGlobalKeyInput } from '@/lib/admin/validation'
import { isAIProvider } from '@/lib/ai/settings-validation'
import { adminDbError } from '@/lib/admin/errors'
import { verifyOpenRouterKey } from '@/lib/ai/verify-openrouter-key'
import { invalidateSystemKeys, primeSystemKeys } from '@/lib/ai/system-keys'
import { apiError } from '@/lib/i18n/api-error'

export const runtime = 'nodejs'

/**
 * Global AI keys (admin only). Write-only: the key is encrypted in the database with the service
 * role and the response carries only the source and the last 4 characters. Neither the key nor the
 * request body is logged. An athlete's own key still overrides these.
 */

const noStore = { headers: { 'Cache-Control': 'no-store' } }

async function view() {
  invalidateSystemKeys()
  await primeSystemKeys()
  return NextResponse.json({ keys: globalKeys() }, noStore)
}

export async function GET() {
  const a = await requireAdmin()
  if (!a.ok) return a.response
  return view()
}

export async function PUT(request: Request) {
  const a = await requireAdmin()
  if (!a.ok) return a.response

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return apiError('api.invalidJson', 400)
  }
  const input = parseGlobalKeyInput(body)
  if (!input.ok) {
    return apiError(input.error === 'provider' ? 'api.aiInvalidProvider' : 'api.aiInvalidKey', 400, { code: `invalid_${input.error}` })
  }

  // Same check as an athlete's own OpenRouter key: refuse a rejected key, save one that could not be checked.
  if (input.provider === 'openrouter') {
    if ((await verifyOpenRouterKey(input.apiKey)) === 'rejected') return apiError('api.aiKeyRejected', 400, { code: 'key_rejected' })
  }

  const admin = await createAdminClient()
  const { data: enc, error: encError } = await admin.rpc('encrypt_api_key', { key_text: input.apiKey })
  if (encError || typeof enc !== 'string') return adminDbError('key encryption failed', encError ?? {}, 'encrypt', input.apiKey)
  const { error } = await admin
    .from('global_ai_keys')
    .upsert({ provider: input.provider, api_key_enc: enc, updated_by: a.admin.email, updated_at: new Date().toISOString() })
  if (error) return adminDbError('key save failed', error, 'save', input.apiKey)
  console.info('[admin] global key set', { by: a.admin.email, provider: input.provider })
  return view()
}

/** `DELETE /api/admin/keys?provider=openai`. The env variable, if any, applies again. */
export async function DELETE(request: Request) {
  const a = await requireAdmin()
  if (!a.ok) return a.response
  const provider = new URL(request.url).searchParams.get('provider')
  if (!isAIProvider(provider)) return apiError('api.aiInvalidProvider', 400, { code: 'invalid_provider' })

  const admin = await createAdminClient()
  const { error } = await admin.from('global_ai_keys').delete().eq('provider', provider)
  if (error) return adminDbError('key remove failed', error, 'save')
  console.info('[admin] global key removed', { by: a.admin.email, provider })
  return view()
}
