import type { AIProvider } from '@/types/database'
import { AI_ROLES, DEFAULT_MODELS, DEFAULT_MODEL_KEYS, type AIRole, type DefaultModelKey } from './models'

export const AI_PROVIDERS: readonly AIProvider[] = ['openai', 'anthropic', 'google', 'mistral', 'openrouter']

const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,99}$/
const KEY_MIN = 8
const KEY_MAX = 512

export function isAIProvider(value: unknown): value is AIProvider {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value)
}

export type AISettingsInput =
  | { ok: true; provider: AIProvider; model: string; apiKey: string | undefined }
  | { ok: false; error: 'provider' | 'model' | 'key' }

/**
 * Validates a PUT body. `apiKey` undefined or an empty string means "keep the saved key".
 * The model falls back to the provider default when blank.
 */
export function parseAISettingsInput(body: unknown): AISettingsInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (!isAIProvider(b.provider)) return { ok: false, error: 'provider' }

  const rawModel = typeof b.model === 'string' ? b.model.trim() : ''
  const model = rawModel || DEFAULT_MODELS[b.provider]
  if (!MODEL_RE.test(model)) return { ok: false, error: 'model' }

  let apiKey: string | undefined
  if (b.apiKey !== undefined && b.apiKey !== null) {
    if (typeof b.apiKey !== 'string') return { ok: false, error: 'key' }
    const key = b.apiKey.trim()
    if (key) {
      if (key.length < KEY_MIN || key.length > KEY_MAX || /\s/.test(key) || /[^\x21-\x7e]/.test(key)) {
        return { ok: false, error: 'key' }
      }
      apiKey = key
    }
  }
  return { ok: true, provider: b.provider, model, apiKey }
}

/** Last 4 characters of a key, the only part ever sent back to the browser. */
export function keyHint(key: string | null): string | null {
  return key ? key.slice(-4) : null
}

/** Overrides for the roles the athlete can configure (see `rolesForFeatures`). */
export type RoleModels = Partial<Record<AIRole, string | null>>
export type RoleModelsInput = { ok: true; models: RoleModels } | { ok: false; role: AIRole }

/**
 * Validates the per-role overrides of a PUT body (`{coach, analyst, nutrition, meal, habits}`). A missing,
 * null or blank value means "no override" (the default model is used). An override has no provider
 * of its own: it runs on the saved provider, so a `vendor/model` id is only accepted for OpenRouter.
 */
export function parseRoleModelsInput(
  body: unknown,
  provider: AIProvider,
  /** Only these roles are read. A role of a disabled module that carries a value is refused, a blank one is ignored. */
  roles: readonly AIRole[] = AI_ROLES
): RoleModelsInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const models: RoleModels = {}
  for (const role of AI_ROLES.filter((r) => !roles.includes(r))) {
    const raw = b[role]
    if (typeof raw === 'string' ? raw.trim() : raw != null) return { ok: false, role }
  }
  for (const role of roles) {
    const raw = b[role]
    if (raw === undefined || raw === null) {
      models[role] = null
      continue
    }
    if (typeof raw !== 'string') return { ok: false, role }
    const id = raw.trim()
    if (!id) {
      models[role] = null
      continue
    }
    if (!MODEL_RE.test(id) || (provider !== 'openrouter' && id.includes('/'))) return { ok: false, role }
    models[role] = id
  }
  return { ok: true, models }
}

/** A model id is valid when it matches the charset, and a `vendor/model` id only for OpenRouter. */
export function isValidModelId(id: string, provider: AIProvider): boolean {
  return MODEL_RE.test(id) && (provider === 'openrouter' || !id.includes('/'))
}

export type DefaultModelsInput =
  | { ok: true; provider: AIProvider; models: Partial<Record<DefaultModelKey, string>> }
  | { ok: false; error: 'provider' | 'model' }

/**
 * `{ provider, models: { default?, coach?, analyst?, nutrition?, meal?, habits? } }`. A missing, null or blank
 * value means "no default" and is left out. Anything else must be a valid model id for the provider.
 */
export function parseDefaultModelsInput(body: unknown): DefaultModelsInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (!isAIProvider(b.provider)) return { ok: false, error: 'provider' }
  const raw = (b.models && typeof b.models === 'object' ? b.models : {}) as Record<string, unknown>
  const models: Partial<Record<DefaultModelKey, string>> = {}
  for (const key of DEFAULT_MODEL_KEYS) {
    const v = raw[key]
    if (v === undefined || v === null) continue
    if (typeof v !== 'string') return { ok: false, error: 'model' }
    const id = v.trim()
    if (!id) continue
    if (!isValidModelId(id, b.provider)) return { ok: false, error: 'model' }
    models[key] = id
  }
  return { ok: true, provider: b.provider, models }
}
