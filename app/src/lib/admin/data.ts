import 'server-only'
import { createAdminClient } from '@/lib/supabase/server'
import { AI_PROVIDERS, keyHint } from '@/lib/ai/settings-validation'
import { SYSTEM_KEY_ENV, systemKeyFor, systemKeySource, type SystemKeySource } from '@/lib/ai/system-keys'
import { readGlobalCap, usageDay } from '@/lib/ai/usage-limit'
import { isAdmin } from '@/lib/admin/admins'
import { normalizeEmail } from '@/lib/features/server'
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
  features: Record<Feature, boolean>
  /** Per-athlete daily AI limit, null when the global one applies. */
  aiCap: number | null
  /** AI requests counted today (UTC). */
  aiUsedToday: number
  /** The account is banned: it cannot sign in. */
  disabled: boolean
  /** The email is in ADMIN_EMAILS (cannot be disabled). */
  isAdmin: boolean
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

/** Every athlete (auth users, capped at 1000) plus emails granted who have not signed in yet. */
export async function listAthletes(): Promise<AthleteAccess[]> {
  const admin = await createAdminClient()

  const users: { id: string; email: string; last_sign_in_at: string | null; banned_until: string | null }[] = []
  for (let page = 1; users.length < MAX_USERS; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: PER_PAGE })
    if (error) throw new Error('listUsers failed')
    for (const u of data.users) if (u.email) users.push({ id: u.id, email: normalizeEmail(u.email), last_sign_in_at: u.last_sign_in_at ?? null, banned_until: u.banned_until ?? null })
    if (data.users.length < PER_PAGE) break
  }

  const [{ data: grants }, { data: settings }, { data: caps }, { data: usage }] = await Promise.all([
    admin.from('feature_access').select('email, feature'),
    admin.from('user_settings').select('user_id, ai_provider, ai_api_key_enc'),
    admin.from('ai_user_limits').select('user_id, daily_cap'),
    admin.from('ai_usage').select('user_id, calls').eq('day', usageDay()),
  ])
  const capByUser = new Map((caps ?? []).map((c) => [c.user_id, c.daily_cap]))
  const usedByUser = new Map((usage ?? []).map((u) => [u.user_id, u.calls]))
  const granted = new Set((grants ?? []).map((g) => `${g.email}:${g.feature}`))
  const own = new Map((settings ?? []).filter((s) => s.ai_api_key_enc).map((s) => [s.user_id, s.ai_provider]))

  const emails = new Set<string>(users.map((u) => u.email))
  for (const g of grants ?? []) emails.add(g.email)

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
        aiCap: (u && capByUser.get(u.id)) ?? null,
        aiUsedToday: (u && usedByUser.get(u.id)) || 0,
        disabled: !!u?.banned_until && Date.parse(u.banned_until) > Date.now(),
        isAdmin: isAdmin(email),
        features: Object.fromEntries(
          FEATURES.map((f) => [f, granted.has(`${email}:${f}`)])
        ) as AthleteAccess['features'],
      }
    })
}

export interface AllowListView {
  /** Emails saved in the portal. */
  saved: { email: string; addedBy: string | null }[]
  /** Everyone with a Google login may sign in because no email is saved. */
  open: boolean
}

export async function allowListView(): Promise<AllowListView> {
  const admin = await createAdminClient()
  const { data } = await admin.from('allowed_emails').select('email, added_by').order('email')
  const saved = (data ?? []).map((r) => ({ email: r.email, addedBy: r.added_by }))
  return { saved, open: saved.length === 0 }
}

/** Global daily AI limit shown in the portal (null: unlimited or the table is missing). */
export async function globalAiCap(): Promise<number | null> {
  return readGlobalCap(true).catch(() => null)
}

export type LimitsStatus = { ok: true } | { ok: false; reason: 'migration' | 'database' }

const MISSING = new Set(['42P01', 'PGRST205', '42883', 'PGRST202'])

/**
 * Can the usage limit be checked right now? The limit fails open, so when this is not ok the requests are
 * NOT being limited and only the AI provider's own quota applies. Probes the table and the function
 * (`claim_ai_call` with a cap of 0 answers false without writing anything).
 */
export async function limitsStatus(): Promise<LimitsStatus> {
  try {
    const admin = await createAdminClient()
    const table = await admin.from('app_settings').select('key').limit(1)
    if (table.error) return { ok: false, reason: MISSING.has(table.error.code ?? '') ? 'migration' : 'database' }
    const fn = await admin.rpc('claim_ai_call', { p_user_id: '00000000-0000-0000-0000-000000000000', p_cap: 0, p_day: usageDay() })
    if (fn.error) return { ok: false, reason: MISSING.has(fn.error.code ?? '') ? 'migration' : 'database' }
    return { ok: true }
  } catch {
    return { ok: false, reason: 'database' }
  }
}
