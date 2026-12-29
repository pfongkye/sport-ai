import { classifyProviderError, providerErrorResponse } from '@/lib/ai/provider-errors'
import { enforceAiLimit } from '@/lib/ai/usage-limit'
import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { createClient } from '@/lib/supabase/server'
import { isValidTimeZone, tzFromCookieHeader } from '@/lib/plan/timezone'
import { parseConstraints } from '@/lib/plan/constraints'
import { generateTrainingPlan, PlanGenerationError } from '@/lib/ai/workflows/generate-plan'

export const runtime = 'nodejs'
// Up to two structured LLM calls (one feedback retry); keep a ceiling above PLAN_TOTAL_BUDGET_MS (170 s). Cloud Run's request timeout default is 300 s.
export const maxDuration = 180

const STATUS_BY_CODE: Record<PlanGenerationError['code'], number> = {
  GOAL_DATE_INVALID: 400,
  GOAL_TOO_SOON: 400,
  CONSTRAINTS_INVALID: 400,
  AI_NOT_CONFIGURED: 503,
  TIMEOUT: 504,
  GENERATION_FAILED: 502,
  INVALID_PLAN: 422,
  PERSIST_FAILED: 500,
}

/**
 * POST /api/plan/generate
 * Body: { goal?: string, goalDate?: 'YYYY-MM-DD', timeZone?: IANA zone,
 *         constraints?: { unavailableWeekdays?: string[], notes?: string,
 *           race?: { distance: '5k'|'10k'|'half'|'marathon'|'other', distanceKm?: number (other only), targetTimeS?: number },
 *           limits?: { maxWeeklyKm?: number, maxLongRunKm?: number, taperDays?: number } } }
 * `race` needs `goalDate` (the race date, always scheduled even on a non-training weekday). Limits are
 * clamped to the allowed band for the distance. All of it is parsed by parseConstraints; any invalid
 * value returns 400 CONSTRAINTS_INVALID. Free text is never parsed for distances or times.
 * A valid `timeZone` wins over the `tz` cookie and the stored setting for this request.
 * Generates a plan with the same workflow the chat tool uses and archives the
 * previous active plan. Returns { planId, sessionCount, ... }.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const aiLimited = await enforceAiLimit(user.id)
  if (aiLimited) return aiLimited

  let body: { goal?: unknown; goalDate?: unknown; timeZone?: unknown; constraints?: unknown } = {}
  try {
    const text = await request.text()
    if (text.trim()) body = JSON.parse(text) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const goal = typeof body.goal === 'string' && body.goal.trim() ? body.goal.trim() : null
  const goalDate =
    typeof body.goalDate === 'string' && body.goalDate.trim() ? body.goalDate.trim() : null

  const parsed = parseConstraints(body.constraints)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, code: 'CONSTRAINTS_INVALID' }, { status: 400 })

  const timeZone = isValidTimeZone(body.timeZone)
    ? body.timeZone
    : tzFromCookieHeader(request.headers.get('cookie'))
  try {
    const result = await generateTrainingPlan(supabase, user.id, { goal, goalDate, timeZone, constraints: parsed.value })
    return NextResponse.json(result, { status: 201 })
  } catch (err) {
    if (err instanceof PlanGenerationError) {
      // A provider problem (key, quota, rate limit, model) gets its own explanation instead of the generic text.
      if (err.code === 'GENERATION_FAILED' && err.cause && classifyProviderError(err.cause).kind !== 'unknown') {
        return providerErrorResponse(err.cause, 'plan/generate')
      }
      return NextResponse.json(
        { error: err.message, code: err.code, issues: err.issues },
        { status: STATUS_BY_CODE[err.code] ?? 500 }
      )
    }
    console.error('[plan/generate] unexpected failure', err)
    return apiError('api.planFailed', 500)
  }
}
