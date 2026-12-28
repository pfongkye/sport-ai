import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { AI_PROVIDERS, keyHint } from '@/lib/ai/settings-validation'
import { SYSTEM_KEY_ENV, systemKeyFor, systemKeySource, type SystemKeySource } from '@/lib/ai/system-keys'
import { envFeatureEmails, normalizeEmail } from '@/lib/features/server'
import { FEATURES, type Feature } from '@/lib/features/types'
import type { AIProvider } from '@/types/database'

export interface GlobalKeyView {
  provider: AIProvider
  /** Where the key used when an athlete has none comes from. */
  source: SystemKeySource
  /** Last 4 characters of the active system key. The key itself never leaves the server. */
  hint: string | null
  /** An env variable exists for the provider (it is the fallback if the portal key is removed). */
  envFallback: boolean
}

export interface AthleteAccess {
  email: string
  userId: string | null
  lastSignInAt: string | null
  /** The athlete saved their own AI key, which overrides the global one. */
  ownKeyProvider: AIProvider | null
  features: Record<Feature, { granted: boolean; viaEnv: boolean }>
}

/** Call `primeSystemKeys()` first so the portal keys are in the snapshot. */
export function globalKeys(env: Record<string, string | undefined> = process.env): GlobalKeyView[] {
  return AI_PROVIDERS.map((provider) => {
    const source = systemKeySource(provider, env)
    return {
      provider,
      source,
      hint: keyHint(systemKeyFor(provider, env)),
      envFallback: !!env[SYSTEM_KEY_ENV[provider]],
    }
  })
}

const MAX_USERS = 1000
const PER_PAGE = 200

/** Every athlete (auth users, capped at 1000) plus emails granted or listed in env who have not signed in yet. */
export async function listAthletes(): Promise<AthleteAccess[]> {
  const admin = await createAdminClient()

  const users: { id: string; email: string; last_sign_in_at: string | null }[] = []
  for (let page = 1; users.length < MAX_USERS; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PER_PAGE })
    if (error) throw new Error('listUsers failed')
    for (const u of data.users) if (u.email) users.push({ id: u.id, email: normalizeEmail(u.email), last_sign_in_at: u.last_sign_in_at ?? null })
    if (data.users.length < PER_PAGE) break
  }

  const [{ data: grants }, { data: settings }] = await Promise.all([
    admin.from('feature_access').select('email, feature'),
    admin.from('user_settings').select('user_id, ai_provider, ai_api_key_enc'),
  ])
  const granted = new Set((grants ?? []).map((g) => `${g.email}:${g.feature}`))
  const own = new Map((settings ?? []).filter((s) => s.ai_api_key_enc).map((s) => [s.user_id, s.ai_provider]))

  const envByFeature = Object.fromEntries(FEATURES.map((f) => [f, new Set(envFeatureEmails(f))])) as Record<Feature, Set<string>>
  const emails = new Set<string>(users.map((u) => u.email))
  for (const g of grants ?? []) emails.add(g.email)
  for (const f of FEATURES) for (const e of envByFeature[f]) emails.add(e)

  const byEmail = new Map(users.map((u) => [u.email, u]))
  return [...emails]
    .sort((a, b) => a.localeCompare(b))
    .map((email) => {
      const u = byEmail.get(email)
      return {
        email,
        userId: u?.id ?? null,
        lastSignInAt: u?.last_sign_in_at ?? null,
        ownKeyProvider: (u && own.get(u.id)) || null,
        features: Object.fromEntries(
          FEATURES.map((f) => [f, { granted: granted.has(`${email}:${f}`), viaEnv: envByFeature[f].has(email) }])
        ) as AthleteAccess['features'],
      }
    })
}
