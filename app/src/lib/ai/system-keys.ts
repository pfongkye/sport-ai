import { createAdminClient } from '@/lib/supabase/server'
import type { AIProvider } from '@/types/database'

/**
 * System-wide AI keys, one per provider. Precedence at call time:
 *   1. the athlete's own key (user_settings.ai_api_key_enc), handled by the callers,
 *   2. the global key saved in the admin portal (`global_ai_keys`, encrypted),
 *   3. the *_API_KEY environment variable of the provider.
 *
 * `resolveModel` and friends are synchronous, so the database keys are read into a short-lived
 * in-memory snapshot by `primeSystemKeys()`, which `resolveUserAISettings` awaits before any model
 * is built. The snapshot lives 30 seconds per server instance: a key changed in the portal reaches
 * the other Cloud Run instances within that time (the instance that served the change refreshes at once).
 *
 * If the table cannot be read (migration 031 not applied, database down) the snapshot is empty and the
 * env variables apply, so a missing migration never breaks AI calls.
 */
export const SYSTEM_KEY_ENV: Record<AIProvider, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  mistral: 'MISTRAL_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
}

const TTL_MS = 30_000

type Snapshot = Partial<Record<AIProvider, string>>
let snapshot: Snapshot = {}
let loadedAt = 0
let inflight: Promise<void> | null = null

async function load(): Promise<void> {
  const next: Snapshot = {}
  try {
    const admin = await createAdminClient()
    const { data, error } = await admin.from('global_ai_keys').select('provider, api_key_enc')
    if (!error && data) {
      await Promise.all(
        (data as unknown as { provider: AIProvider; api_key_enc: string }[]).map(async (row) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data: key } = await admin.rpc('decrypt_api_key' as any, { key_enc: row.api_key_enc })
          if (typeof key === 'string' && key) next[row.provider] = key
        })
      )
    }
  } catch {
    // Unreadable: fall through to the env variables.
  }
  snapshot = next
  loadedAt = Date.now()
}

/** Refreshes the snapshot when it is older than 30 seconds. Never throws. */
export async function primeSystemKeys(): Promise<void> {
  if (Date.now() - loadedAt < TTL_MS) return
  inflight ??= load().finally(() => {
    inflight = null
  })
  await inflight
}

/** Forgets the snapshot so the next `primeSystemKeys()` reads the database. Called after a portal write. */
export function invalidateSystemKeys(): void {
  loadedAt = 0
}

export type SystemKeySource = 'database' | 'env' | 'none'

/** The system key for a provider: portal key first, then the environment variable. Null when neither is set. */
export function systemKeyFor(
  provider: AIProvider,
  env: Record<string, string | undefined> = process.env
): string | null {
  return snapshot[provider] || env[SYSTEM_KEY_ENV[provider]] || null
}

/** Where the system key of a provider comes from, for the admin portal. */
export function systemKeySource(provider: AIProvider, env: Record<string, string | undefined> = process.env): SystemKeySource {
  if (snapshot[provider]) return 'database'
  return env[SYSTEM_KEY_ENV[provider]] ? 'env' : 'none'
}

/** Test helper. */
export function __setSystemKeySnapshot(next: Snapshot): void {
  snapshot = next
  loadedAt = Date.now()
}
