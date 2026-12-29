import { NextResponse } from 'next/server'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { resolveUserAISettings, DEFAULT_MODELS } from '@/lib/ai/provider'
import { keyHint, parseAISettingsInput } from '@/lib/ai/settings-validation'
import { classifySaveError, logSafe, ROW_MISSING, type ClassifiedError } from '@/lib/ai/settings-errors'
import { verifyOpenRouterKey } from '@/lib/ai/verify-openrouter-key'
import { apiError } from '@/lib/i18n/api-error'
import { ROLE_COLUMNS } from '@/lib/ai/models'
import type { AIProvider } from '@/types/database'

const CLEARED_ROLE_COLUMNS = Object.fromEntries(Object.values(ROLE_COLUMNS).map((c) => [c, null]))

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

function view(provider: AIProvider, model: string, key: string | null, hasKey: boolean, verified?: boolean | null) {
  return { provider, model, hasKey, keyHint: hasKey ? keyHint(key) : null, ...(verified === undefined ? {} : { verified }) }
}

/** Logs only the Postgres code and message (key redacted), never the request body, and answers with a safe code. */
function failure(label: string, c: ClassifiedError, error: { code?: string | null; message?: string | null } | null, secret?: string) {
  console.error(`[settings/ai] ${label}`, {
    code: c.code,
    pg: error?.code ?? null,
    message: logSafe(error?.message, secret),
  })
  return apiError(c.messageKey, c.status, { code: c.code })
}

export async function GET() {
  const user = await currentUser()
  if (!user) return apiError('api.unauthorized', 401)
  const { settings, userApiKey } = await resolveUserAISettings(user.id, { applyAdminDefaults: false })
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
    return apiError(key[input.error], 400, { code: `invalid_${input.error}` })
  }

  // A saved key belongs to the saved provider and must never go to another vendor. Switching
  // provider with a saved key and no new key is refused (nothing is written, the key is kept).
  // With no saved key the system key of the chosen provider is used, so the switch is allowed.
  const { settings: before } = await resolveUserAISettings(user.id, { applyAdminDefaults: false })
  const providerChanged = !!before && before.ai_provider !== input.provider
  if (!input.apiKey && before?.ai_api_key_enc && providerChanged) {
    return apiError('api.aiKeyRequiredOnSwitch', 409)
  }

  // Reject a key OpenRouter refuses before anything is written. If OpenRouter cannot be reached the
  // key is saved anyway and the response says it was not verified.
  let verified: boolean | null = null
  if (input.provider === 'openrouter' && input.apiKey) {
    const check = await verifyOpenRouterKey(input.apiKey)
    if (check === 'rejected') return apiError('api.aiKeyRejected', 400, { code: 'key_rejected' })
    verified = check === 'valid'
  }

  const admin = await createAdminClient()
  const update: { ai_provider: AIProvider; ai_model: string; ai_api_key_enc?: string } = {
    ai_provider: input.provider,
    ai_model: input.model,
  }
  // Per-role overrides are model ids of the previous provider: a new provider starts from its default.
  if (providerChanged) Object.assign(update, CLEARED_ROLE_COLUMNS)
  if (input.apiKey) {
    const { data: enc, error: encError } = await admin.rpc('encrypt_api_key', { key_text: input.apiKey })
    if (encError || typeof enc !== 'string') {
      return failure('key encryption failed', classifySaveError(encError ?? {}, 'encrypt'), encError, input.apiKey)
    }
    update.ai_api_key_enc = enc
  }

  // Only the caller's own row; the row exists from signup (trigger in 007).
  // The athlete saved these settings themselves, so admin default models never replace them, even when the
  // model they saved is the built-in default (migration 034; without it the save works as before).
  const withChosen = { ...update, ai_model_chosen: true }
  const save = (row: object) =>
    admin.from('user_settings').update(row).eq('user_id', user.id).select('ai_provider, ai_model, ai_api_key_enc').maybeSingle()
  let { data: saved, error } = await save(withChosen)
  if (error && (error.code === '42703' || error.code === 'PGRST204')) ({ data: saved, error } = await save(update))
  if (error) return failure('save failed', classifySaveError(error, 'save'), error, input.apiKey)
  if (!saved) return failure('save failed', ROW_MISSING, { code: null, message: 'no user_settings row' })
  const hasKey = !!saved.ai_api_key_enc
  const key = input.apiKey ?? (hasKey ? (await resolveUserAISettings(user.id, { applyAdminDefaults: false })).userApiKey : null)
  return NextResponse.json(view(saved.ai_provider, saved.ai_model, key, hasKey, verified), {
    headers: { 'Cache-Control': 'no-store' },
  })
}

/** Removes the saved key and goes back to the system default provider and model. */
export async function DELETE() {
  const user = await currentUser()
  if (!user) return apiError('api.unauthorized', 401)
  const admin = await createAdminClient()
  const reset = { ai_api_key_enc: null, ai_provider: 'openai' as const, ai_model: DEFAULT_MODELS.openai, ...CLEARED_ROLE_COLUMNS }
  const clear = (row: object) => admin.from('user_settings').update(row).eq('user_id', user.id).select('user_id').maybeSingle()
  // Back to the app defaults: the athlete no longer chose a model, so admin default models apply again.
  let { error } = await clear({ ...reset, ai_model_chosen: false })
  if (error && (error.code === '42703' || error.code === 'PGRST204')) ({ error } = await clear(reset))
  if (error) return failure('remove failed', classifySaveError(error, 'save'), error)
  // No row means no saved key to remove, so the end state is already what DELETE asks for.
  return NextResponse.json(view('openai', DEFAULT_MODELS.openai, null, false), {
    headers: { 'Cache-Control': 'no-store' },
  })
}
