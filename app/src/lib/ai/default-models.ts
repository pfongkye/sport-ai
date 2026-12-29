import { createAdminClient } from '@/lib/supabase/server'
import { DEFAULT_MODEL_KEYS, type AdminDefaultModels } from './models'
import { AI_PROVIDERS, isValidModelId } from './settings-validation'

/**
 * Default models set in the admin portal, stored in `app_settings` under `ai_default_models` as
 * `{ [provider]: { default?, coach?, analyst?, nutrition?, meal?, habits? } }`. Applied by
 * `resolveUserAISettings` through `applyAdminDefaults` (see models.ts for the rule).
 *
 * Read into a 30 s per-instance snapshot (`primeDefaultModels`) so the synchronous model resolvers need no
 * database call. Anything unreadable or malformed is dropped, so a bad value never breaks AI calls: the
 * built-in defaults apply.
 */
export const DEFAULT_MODELS_KEY = 'ai_default_models'
const TTL_MS = 30_000

let snapshot: AdminDefaultModels = {}
let loadedAt = 0
let inflight: Promise<void> | null = null

/** Keeps only known providers and keys with a valid model id. */
export function sanitizeDefaultModels(value: unknown): AdminDefaultModels {
  const out: AdminDefaultModels = {}
  if (!value || typeof value !== 'object') return out
  for (const provider of AI_PROVIDERS) {
    const raw = (value as Record<string, unknown>)[provider]
    if (!raw || typeof raw !== 'object') continue
    const models: Record<string, string> = {}
    for (const key of DEFAULT_MODEL_KEYS) {
      const id = (raw as Record<string, unknown>)[key]
      if (typeof id === 'string' && isValidModelId(id.trim(), provider)) models[key] = id.trim()
    }
    if (Object.keys(models).length) out[provider] = models
  }
  return out
}

async function load(): Promise<void> {
  try {
    const admin = await createAdminClient()
    const { data, error } = await admin.from('app_settings').select('value').eq('key', DEFAULT_MODELS_KEY).maybeSingle()
    snapshot = !error ? sanitizeDefaultModels(data?.value) : {}
  } catch {
    snapshot = {}
  }
  loadedAt = Date.now()
}

/** Refreshes the snapshot when older than 30 seconds. Never throws. */
export async function primeDefaultModels(): Promise<AdminDefaultModels> {
  if (Date.now() - loadedAt >= TTL_MS) {
    inflight ??= load().finally(() => {
      inflight = null
    })
    await inflight
  }
  return snapshot
}

export function invalidateDefaultModels(): void {
  loadedAt = 0
}

/** Test helper. */
export function __setDefaultModels(next: AdminDefaultModels): void {
  snapshot = next
  loadedAt = Date.now()
}
