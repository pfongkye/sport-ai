import type { AIProvider } from '@/types/database'
import { DEFAULT_MODELS } from './models'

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
