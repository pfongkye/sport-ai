import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/server'
import { apiError } from '@/lib/i18n/api-error'

/**
 * Daily cap on AI requests per athlete, set in the admin portal. Protects the GLOBAL key: an athlete who
 * saved their own API key is never capped. Counted per UTC day (`ai_usage`), one per user-facing AI request
 * (coach message, activity insight, plan generation, replan preview, voice transcription). Nutrition
 * analysis keeps its own cap, and the weekly cron and the memory backfill are not counted.
 *
 * Cap order: the athlete's own limit (`ai_user_limits`, 0 blocks AI), then the global cap (`app_settings`
 * key `ai_daily_cap`), else unlimited. FAIL OPEN: if the tables or the function are missing (migration 033
 * not applied) or the database errors, the request goes through and the error is logged.
 */
export const GLOBAL_CAP_KEY = 'ai_daily_cap'
const TTL_MS = 30_000

let globalCap: number | null = null
let loadedAt = 0

/** Global cap, cached 30 s per instance. Null means unlimited. */
export async function readGlobalCap(force = false): Promise<number | null> {
  if (!force && Date.now() - loadedAt < TTL_MS) return globalCap
  const admin = await createAdminClient()
  const { data, error } = await admin.from('app_settings').select('value').eq('key', GLOBAL_CAP_KEY).maybeSingle()
  if (error) throw error
  const cap = (data?.value as { cap?: unknown } | null | undefined)?.cap
  globalCap = typeof cap === 'number' && Number.isInteger(cap) && cap >= 0 ? cap : null
  loadedAt = Date.now()
  return globalCap
}

export function invalidateGlobalCap(): void {
  loadedAt = 0
}

/** UTC day, `YYYY-MM-DD`. */
export function usageDay(now = new Date()): string {
  return now.toISOString().slice(0, 10)
}

/**
 * Claims one AI request for the athlete. Returns a 429 response when the cap is reached, else null.
 * Call right after the 401 check of an AI route: `const limited = await enforceAiLimit(user.id); if (limited) return limited`.
 */
export async function enforceAiLimit(userId: string): Promise<NextResponse | null> {
  try {
    const admin = await createAdminClient()
    const [{ data: own }, { data: override }, cap] = await Promise.all([
      admin.from('user_settings').select('ai_api_key_enc').eq('user_id', userId).maybeSingle(),
      admin.from('ai_user_limits').select('daily_cap').eq('user_id', userId).maybeSingle(),
      readGlobalCap(),
    ])
    if (own?.ai_api_key_enc) return null
    const effective = typeof override?.daily_cap === 'number' ? override.daily_cap : cap
    if (effective === null) return null
    const { data: ok, error } = await admin.rpc('claim_ai_call', { p_user_id: userId, p_cap: effective, p_day: usageDay() })
    if (error) throw error
    if (ok === true) return null
    return apiError('api.aiLimitReached', 429, { code: 'ai_limit_reached' })
  } catch (err) {
    console.error('[ai/usage-limit] check failed, letting the request through', err instanceof Error ? err.message : String(err))
    return null
  }
}

/** Test helper. */
export function __resetGlobalCap(): void {
  globalCap = null
  loadedAt = 0
}
