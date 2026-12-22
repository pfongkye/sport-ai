import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { getLocale } from '@/lib/i18n/server'
import { createClient } from '@/lib/supabase/server'
import { tzFromCookieHeader } from '@/lib/plan/timezone'
import { applyReplan, ReplanError } from '@/lib/plan/replan'
import { CHANGES, type ReplanItem } from '@/lib/plan/replan-rules'

export const runtime = 'nodejs'

const MAX_CHANGES = 20

/**
 * POST /api/plan/replan/apply
 * Body: { weekStart: 'YYYY-MM-DD', changes: [{ sessionId, change, newDate?, targetDistanceM?, targetDurationS?, reason? }] }
 * Applies the changes the athlete accepted from a preview. The list is validated again on the server
 * (nothing from the browser is trusted) and edits go through adjustUpcomingSessions.
 * Returns { applied: [...], rejected: [...] }. 401, 400 invalid body, 404 no active plan.
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { weekStart?: unknown; changes?: unknown }
  try {
    body = JSON.parse(await request.text())
  } catch {
    return apiError('api.invalidJson', 400)
  }
  if (!body || typeof body !== 'object' || typeof body.weekStart !== 'string') {
    return apiError('api.replanWeekInvalid', 400, { code: 'WEEK_INVALID' })
  }
  if (
    !Array.isArray(body.changes) ||
    body.changes.length === 0 ||
    body.changes.length > MAX_CHANGES
  ) {
    return apiError('api.replanChangesInvalid', 400, { code: 'CHANGES_INVALID' })
  }
  const changes: ReplanItem[] = []
  for (const c of body.changes as Record<string, unknown>[]) {
    if (
      !c ||
      typeof c !== 'object' ||
      typeof c.sessionId !== 'string' ||
      !(CHANGES as readonly unknown[]).includes(c.change)
    ) {
      return apiError('api.replanChangesInvalid', 400, { code: 'CHANGES_INVALID' })
    }
    changes.push({
      sessionId: c.sessionId,
      change: c.change as ReplanItem['change'],
      newDate: typeof c.newDate === 'string' ? c.newDate : null,
      targetDistanceM: typeof c.targetDistanceM === 'number' ? c.targetDistanceM : null,
      targetDurationS: typeof c.targetDurationS === 'number' ? c.targetDurationS : null,
      reason: typeof c.reason === 'string' ? c.reason : null,
    })
  }

  try {
    const result = await applyReplan(
      supabase,
      user.id,
      { weekStart: body.weekStart, changes },
      { locale: await getLocale(), cookieTz: tzFromCookieHeader(request.headers.get('cookie')) }
    )
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof ReplanError) {
      if (err.code === 'NO_PLAN') return apiError('api.replanNoPlan', 404, { code: err.code })
      if (err.code === 'WEEK_INVALID')
        return apiError('api.replanWeekInvalid', 400, { code: err.code })
    }
    console.error('[plan/replan/apply] unexpected failure', err)
    return apiError('api.replanFailed', 500)
  }
}
