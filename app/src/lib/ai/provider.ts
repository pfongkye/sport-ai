import { createOpenAI } from '@ai-sdk/openai'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createAdminClient } from '@/lib/supabase/server'
import { primeSystemKeys, systemKeyFor } from './system-keys'
import { primeDefaultModels } from './default-models'
import { applyAdminDefaults } from './models'
import type { AIProvider, UserSettings } from '@/types/database'

export { DEFAULT_MODELS, AVAILABLE_MODELS, modelForRole } from './models'

/**
 * Fetches user AI settings and decrypts their API key server-side.
 * Returns null for userApiKey if the user hasn't configured one.
 */
export async function resolveUserAISettings(
  userId: string,
  /** `applyAdminDefaults: false` returns what the athlete saved, for the settings screens that edit it. */
  opts: { applyAdminDefaults?: boolean } = {}
): Promise<{
  settings: UserSettings | null
  userApiKey: string | null
}> {
  // Global keys from the admin portal: every model built after this call can fall back to them synchronously.
  await primeSystemKeys()
  const supabase = await createAdminClient()

  const base = 'ai_provider, ai_model, ai_api_key_enc, units, language, timezone, updated_at, user_id'
  const read = (columns: string) => supabase.from('user_settings').select(columns).eq('user_id', userId).single()
  const missingColumn = (e: { code?: string } | null) => !!e && (e.code === '42703' || e.code === 'PGRST204')
  const roles026 = 'ai_model_coach, ai_model_analyst, ai_model_nutrition, ai_model_meal'
  let { data, error } = await read(`${base}, ${roles026}, ai_model_habits, ai_model_chosen`)
  // Migration 034 (record of the athlete's own choice) not applied yet: admin defaults then use the guess in applyAdminDefaults.
  if (missingColumn(error)) ({ data, error } = await read(`${base}, ${roles026}, ai_model_habits`))
  // Migration 028 (habits model) not applied yet: keep the other role overrides.
  if (missingColumn(error)) ({ data, error } = await read(`${base}, ${roles026}`))
  // Migration 026 (per-role models) not applied yet: keep everything else working without overrides.
  if (missingColumn(error)) ({ data, error } = await read(base))
  let settings = data as unknown as UserSettings | null
  if (settings && opts.applyAdminDefaults !== false) {
    settings = applyAdminDefaults(settings, await primeDefaultModels())
  }

  if (error || !settings) {
    return { settings: null, userApiKey: null }
  }

  let userApiKey: string | null = null

  if (settings?.ai_api_key_enc) {
    try {
      // Decrypt using pgcrypto server-side function
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { data: decrypted } = await supabase.rpc('decrypt_api_key' as any, {
        key_enc: settings.ai_api_key_enc,
      })
      userApiKey = decrypted as string | null
    } catch {
      // Key decryption failed — fall back to system default silently
      userApiKey = null
    }
  }

  return { settings, userApiKey }
}

/** True when a call to the provider can authenticate: the athlete's own key or the system key (portal, then env) for that provider. */
export function isAiConfigured(
  provider: AIProvider,
  userApiKey: string | null,
  env: Record<string, string | undefined> = process.env
): boolean {
  return Boolean(userApiKey || systemKeyFor(provider, env))
}

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'
const OPENROUTER_REFERER = process.env.NEXT_PUBLIC_APP_URL || 'https://sportai.app'

/**
 * Resolves an AI SDK v5 LanguageModelV2 for the provider. If the user supplied
 * their own key, use it; else fall back to the system env key for that provider.
 *
 * Shared by the coach agent (`buildCoachAgent`) and the activity parser
 * (`parseActivity`) so both honour the user's provider/key selection.
 */
export function resolveModel(provider: AIProvider, modelId: string, userApiKey: string | null) {
  // The three provider factories return an AI SDK v5 LanguageModelV2; the model
  // type is slightly different per provider, so hold it loosely for the shared
  // drift check below. The returned value preserves each provider's own type.
  const build = () => {
    switch (provider) {
      case 'anthropic': {
        const client = createAnthropic({ apiKey: userApiKey ?? systemKeyFor('anthropic') ?? undefined })
        return client(modelId)
      }
      case 'google': {
        const client = createGoogleGenerativeAI({
          apiKey: userApiKey ?? systemKeyFor('google') ?? undefined,
        })
        return client(modelId)
      }
      case 'openrouter': {
        // OpenRouter is an OpenAI-compatible gateway with no Responses API: use .chat().
        const client = createOpenAI({
          baseURL: OPENROUTER_BASE_URL,
          apiKey: userApiKey ?? systemKeyFor('openrouter') ?? undefined,
          headers: { 'HTTP-Referer': OPENROUTER_REFERER, 'X-Title': 'SportAI' },
        })
        return client.chat(modelId)
      }
      case 'openai':
      default: {
        const client = createOpenAI({ apiKey: userApiKey ?? systemKeyFor('openai') ?? undefined })
        return client(modelId)
      }
    }
  }
  const model = build()
  warnOnModelVersionDrift(model)
  return model
}

/**
 * Preflight guard against @ai-sdk/* version drift that would silently break the
 * coach chat (see AGENTS.md #35, now resolved). We pin the AI SDK v5-era line
 * (`@ai-sdk/openai@4` etc.), which produces a LanguageModelV2 whose
 * `specificationVersion` is a v5-generation value (empirically `'v4'` for
 * `@ai-sdk/openai@4.0.96`). @mastra/core@1.x's standard `agent.stream()` accepts
 * the v5 generation (v2/v3/v4) and REJECTS the legacy `'v1'` models (those are
 * for `streamLegacy()`, which we no longer call). If a stray install floats a
 * provider back to the AI SDK v4 line (`@ai-sdk/openai@1`, spec `'v1'`), the
 * standard stream gate throws and the chat breaks. This logs ONCE, loudly, at
 * model-creation time so drift is obvious in logs rather than a cryptic failure.
 */
const EXPECTED_SPEC_VERSIONS = new Set(['v2', 'v3', 'v4'])
let versionWarned = false
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function warnOnModelVersionDrift(model: any): void {
  if (versionWarned) return
  const spec = model?.specificationVersion
  if (spec && !EXPECTED_SPEC_VERSIONS.has(spec)) {
    versionWarned = true
    console.error(
      `[ai/provider] ⚠ @ai-sdk model specificationVersion is "${spec}" (expected a v5-era ` +
        `version: v2/v3/v4). The installed @ai-sdk/* version has drifted off the pinned v5 line ` +
        `and is INCOMPATIBLE with @mastra/core@1.x's standard agent.stream() — the coach chat ` +
        `will fail. Reinstall deps from the lockfile (in Docker: 'npm ci' in the app container). ` +
        `See AGENTS.md #35.`
    )
  }
}

/**
 * Provider → image generation model. Only providers with an image API are listed:
 * Anthropic and Mistral have none, so they fall back to a system key (see `resolveImageModel`).
 * Ids checked against @ai-sdk/openai 4.0.96 (`OpenAIImageModelId`) and @ai-sdk/google 4.0.99
 * (`GoogleImageModelId`).
 */
export const IMAGE_MODELS: Partial<Record<AIProvider, string>> = {
  openai: 'gpt-image-1',
  google: 'gemini-2.5-flash-image',
}

/** Order tried with the SYSTEM keys when the user's own provider cannot generate images. */
const SYSTEM_IMAGE_PROVIDERS = ['openai', 'google'] as const

function buildImageModel(provider: AIProvider, apiKey: string) {
  const modelId = IMAGE_MODELS[provider]!
  return provider === 'google'
    ? createGoogleGenerativeAI({ apiKey }).image(modelId)
    : createOpenAI({ apiKey }).image(modelId)
}

/**
 * Picks the image model for a user, or null when none is available (the UI then keeps
 * its gradient + emoji placeholder). Order: the user's own provider with their own key
 * (OpenAI or Google), then the system OpenAI key, then the system Google key (portal key first, then OPENAI_API_KEY / GOOGLE_GENERATIVE_AI_API_KEY).
 * Anthropic, Mistral and OpenRouter users therefore only get images when a system key exists.
 */
export function resolveImageModel(
  provider: AIProvider | null | undefined,
  userApiKey: string | null,
  env: Record<string, string | undefined> = process.env
): { model: ReturnType<typeof buildImageModel>; provider: AIProvider; source: 'user' | 'system' } | null {
  if (provider && IMAGE_MODELS[provider] && userApiKey) {
    return { model: buildImageModel(provider, userApiKey), provider, source: 'user' }
  }
  const systemKeys = {
    openai: systemKeyFor('openai', env),
    google: systemKeyFor('google', env),
  }
  for (const p of SYSTEM_IMAGE_PROVIDERS) {
    const key = systemKeys[p]
    if (key) return { model: buildImageModel(p, key), provider: p, source: 'system' }
  }
  return null
}

