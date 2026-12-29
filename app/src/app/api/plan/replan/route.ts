import { enforceAiLimit } from '@/lib/ai/usage-limit'
import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { getLocale } from '@/lib/i18n/server'
import { createClient } from '@/lib/supabase/server'
import { isValidTimeZone, tzFromCookieHeader } from '@/lib/plan/timezone'
import {
  previewReplan,
  ReplanError,
  type ReplanInput,
  type ReplanProposer,
} from '@/lib/plan/replan'
import { isAiConfigured, modelForRole, resolveUserAISettings } from '@/lib/ai/provider'
import { agentProposer, buildHabitsAgent } from '@/lib/ai/agents/habits'
import { makeT } from '@/lib/i18n/translate'

export const runtime = 'nodejs'
// One structured model call with a few tool steps; well under Cloud Run's request timeout.
export const maxDuration = 120

const score = (v: unknown) => (v === undefined || v === null ? null : v)

/**
 * POST /api/plan/replan
 * Body: { weekStart: 'YYYY-MM-DD' (a Monday), mood?, energy?, soreness? (1-5, all three together),
 *         notes?: string, timeZone?: IANA zone }
 * Returns a PREVIEW only: proposed changes with reasons, indicative weather and the form. Nothing is
 * applied (see /api/plan/replan/apply). mood/energy/soreness are stored as today's daily check-in.
 * Without a configured AI the preview comes from the deterministic fallback (`source: 'fallback'`).
 * 401 not signed in, 400 invalid body / week / check-in, 404 no active plan.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const aiLimited = await enforceAiLimit(user.id)
  if (aiLimited) return aiLimited

  let body: Record<string, unknown>
  try {
    const raw: unknown = JSON.parse((await request.text()) || '{}')
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an object')
    body = raw as Record<string, unknown>
  } catch {
    return apiError('api.invalidJson', 400)
  }
  if (typeof body.weekStart !== 'string')
    return apiError('api.replanWeekInvalid', 400, { code: 'WEEK_INVALID' })

  const cookieTz = tzFromCookieHeader(request.headers.get('cookie'))
  const input: ReplanInput = {
    weekStart: body.weekStart,
    mood: score(body.mood) as number | null,
    energy: score(body.energy) as number | null,
    soreness: score(body.soreness) as number | null,
    notes: typeof body.notes === 'string' ? body.notes : null,
    timeZone: isValidTimeZone(body.timeZone) ? body.timeZone : cookieTz,
  }
  const locale = await getLocale()

  // AI is optional: when it is not configured the service uses its deterministic fallback.
  let propose: ReplanProposer | null = null
  try {
    const { settings, userApiKey } = await resolveUserAISettings(user.id)
    const { provider } = modelForRole(settings, 'habits')
    if (isAiConfigured(provider, userApiKey)) {
      const agent = buildHabitsAgent({
        supabase,
        userId: user.id,
        settings,
        userApiKey,
        timeZone: input.timeZone,
      })
      propose = agentProposer(agent)
    }
  } catch (err) {
    console.error(
      '[plan/replan] AI setup failed, using the fallback',
      err instanceof Error ? err.message : String(err)
    )
  }

  try {
    const preview = await previewReplan(supabase, user.id, input, {
      propose,
      locale,
      cookieTz: input.timeZone,
    })
    return NextResponse.json(preview, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof ReplanError) {
      if (err.code === 'NO_PLAN') return apiError('api.replanNoPlan', 404, { code: err.code })
      if (err.code === 'WEEK_INVALID')
        return apiError('api.replanWeekInvalid', 400, { code: err.code })
      if (err.code === 'CHECKIN_INVALID') {
        return NextResponse.json(
          { error: makeT(locale)('api.checkinInvalid'), code: err.code },
          { status: 400 }
        )
      }
    }
    console.error('[plan/replan] unexpected failure', err)
    return apiError('api.replanFailed', 500)
  }
}
