import { FEATURES, type Feature } from '@/lib/features/types'
import { isAIProvider, parseAISettingsInput } from '@/lib/ai/settings-validation'
import type { AIProvider } from '@/types/database'

const EMAIL_RE = /^[^\s@,;<>()"']+@[^\s@,;<>()"']+\.[^\s@,;<>()"']+$/

export function isFeature(value: unknown): value is Feature {
  return typeof value === 'string' && (FEATURES as readonly string[]).includes(value)
}

export type FeatureInput = { ok: true; email: string; feature: Feature; enabled: boolean } | { ok: false }

/** `{ email, feature, enabled }`. The email is trimmed and lowercased, the same identity the env lists use. */
export function parseFeatureInput(body: unknown): FeatureInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (typeof b.email !== 'string' || typeof b.enabled !== 'boolean' || !isFeature(b.feature)) return { ok: false }
  const email = b.email.trim().toLowerCase()
  if (email.length > 254 || !EMAIL_RE.test(email)) return { ok: false }
  return { ok: true, email, feature: b.feature, enabled: b.enabled }
}

export type GlobalKeyInput = { ok: true; provider: AIProvider; apiKey: string } | { ok: false; error: 'provider' | 'key' }

/** `{ provider, apiKey }` with the same key rules as an athlete's own key. */
export function parseGlobalKeyInput(body: unknown): GlobalKeyInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (!isAIProvider(b.provider)) return { ok: false, error: 'provider' }
  const parsed = parseAISettingsInput({ provider: b.provider, apiKey: b.apiKey })
  if (!parsed.ok || !parsed.apiKey) return { ok: false, error: 'key' }
  return { ok: true, provider: b.provider, apiKey: parsed.apiKey }
}

export type AllowedEmailInput = { ok: true; email: string; allowed: boolean } | { ok: false }

/** `{ email, allowed }` for the login allow-list. */
export function parseAllowedEmailInput(body: unknown): AllowedEmailInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (typeof b.email !== 'string' || typeof b.allowed !== 'boolean') return { ok: false }
  const email = b.email.trim().toLowerCase()
  if (email.length > 254 || !EMAIL_RE.test(email)) return { ok: false }
  return { ok: true, email, allowed: b.allowed }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_DAILY_CAP = 100000

export type LimitInput =
  | { ok: true; scope: 'global'; cap: number | null }
  | { ok: true; scope: 'user'; userId: string; cap: number | null }
  | { ok: false }

/** `{ scope: 'global' | 'user', userId?, cap }`. `cap` is a whole number from 0 to 100000, or null to clear it. */
export function parseLimitInput(body: unknown): LimitInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const cap = b.cap
  if (cap !== null && (typeof cap !== 'number' || !Number.isInteger(cap) || cap < 0 || cap > MAX_DAILY_CAP)) return { ok: false }
  if (b.scope === 'global') return { ok: true, scope: 'global', cap }
  if (b.scope === 'user' && typeof b.userId === 'string' && UUID_RE.test(b.userId)) {
    return { ok: true, scope: 'user', userId: b.userId.toLowerCase(), cap }
  }
  return { ok: false }
}

export const ATHLETE_ACTIONS = ['disable', 'enable', 'reset_ai'] as const
export type AthleteAction = (typeof ATHLETE_ACTIONS)[number]
export type AthleteActionInput = { ok: true; userId: string; action: AthleteAction } | { ok: false }

/** `{ userId, action }` with `action` one of disable, enable, reset_ai. */
export function parseAthleteActionInput(body: unknown): AthleteActionInput {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return { ok: false }
  if (typeof b.action !== 'string' || !(ATHLETE_ACTIONS as readonly string[]).includes(b.action)) return { ok: false }
  return { ok: true, userId: b.userId.toLowerCase(), action: b.action as AthleteAction }
}
