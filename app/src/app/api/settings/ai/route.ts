import { NextResponse } from 'next/server'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { resolveUserAISettings, DEFAULT_MODELS } from '@/lib/ai/provider'
import { keyHint, parseAISettingsInput } from '@/lib/ai/settings-validation'
import { apiError } from '@/lib/i18n/api-error'
import type { AIProvider } from '@/types/database'

export const runtime = 'nodejs'

/**
 * The athlete's AI provider settings. The API key is write-only: it is encrypted in the
 * database (pgcrypto, service role) and the browser only ever gets `hasKey` and the last 4
 * characters. Neither the key nor the request body is logged.
 */

async function currentUser() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user
}

function view(provider: AIProvider, model: string, key: string | null, hasKey: boolean) {
  return { provider, model, hasKey, keyHint: hasKey ? keyHint(key) : null }
}

export async function GET() {
  const user = await currentUser()
  if (!user) return apiError('api.unauthorized', 401)
  const { settings, userApiKey } = await resolveUserAISettings(user.id)
  const provider = settings?.ai_provider ?? 'openai'
  const hasKey = !!settings?.ai_api_key_enc
  return NextResponse.json(view(provider, settings?.ai_model ?? DEFAULT_MODELS[provider], userApiKey, hasKey), {
    headers: { 'Cache-Control': 'no-store' },
  })
}

export async function PUT(request: Request) {
  const user = await currentUser()
  if (!user) return apiError('api.unauthorized', 401)

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return apiError('api.invalidJson', 400)
  }
  const input = parseAISettingsInput(body)
  if (!input.ok) {
    const key = { provider: 'api.aiInvalidProvider', model: 'api.aiInvalidModel', key: 'api.aiInvalidKey' } as const
    return apiError(key[input.error], 400)
  }

  // A saved key belongs to the saved provider and must never go to another vendor. Switching
  // provider with a saved key and no new key is refused (nothing is written, the key is kept).
  // With no saved key the system key of the chosen provider is used, so the switch is allowed.
  if (!input.apiKey) {
    const { settings: before } = await resolveUserAISettings(user.id)
    if (before?.ai_api_key_enc && before.ai_provider !== input.provider) {
      return apiError('api.aiKeyRequiredOnSwitch', 409)
    }
  }

  const admin = await createAdminClient()
  const update: { ai_provider: AIProvider; ai_model: string; ai_api_key_enc?: string } = {
    ai_provider: input.provider,
    ai_model: input.model,
  }
  if (input.apiKey) {
    const { data: enc, error: encError } = await admin.rpc('encrypt_api_key', { key_text: input.apiKey })
    if (encError || typeof enc !== 'string') {
      console.error('[settings/ai] key encryption failed')
      return apiError('api.aiSaveFailed', 500)
    }
    update.ai_api_key_enc = enc
  }

  // Only the caller's own row; the row exists from signup (trigger in 007).
  const { data: saved, error } = await admin
    .from('user_settings')
    .update(update)
    .eq('user_id', user.id)
    .select('ai_provider, ai_model, ai_api_key_enc')
    .maybeSingle()
  if (error || !saved) {
    console.error('[settings/ai] save failed', error?.code ?? 'no row')
    return apiError('api.aiSaveFailed', 500)
  }
  const hasKey = !!saved.ai_api_key_enc
  const key = input.apiKey ?? (hasKey ? (await resolveUserAISettings(user.id)).userApiKey : null)
  return NextResponse.json(view(saved.ai_provider, saved.ai_model, key, hasKey), {
    headers: { 'Cache-Control': 'no-store' },
  })
}

/** Removes the saved key and goes back to the system default provider and model. */
export async function DELETE() {
  const user = await currentUser()
  if (!user) return apiError('api.unauthorized', 401)
  const admin = await createAdminClient()
  const { error } = await admin
    .from('user_settings')
    .update({ ai_api_key_enc: null, ai_provider: 'openai', ai_model: DEFAULT_MODELS.openai })
    .eq('user_id', user.id)
  if (error) {
    console.error('[settings/ai] remove failed', error.code)
    return apiError('api.aiSaveFailed', 500)
  }
  return NextResponse.json(view('openai', DEFAULT_MODELS.openai, null, false), {
    headers: { 'Cache-Control': 'no-store' },
  })
}
