import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAthleteToday } from '@/lib/plan/session-guard'
import { mondayOf } from '@/lib/plan/dates'
import { tzFromCookieHeader } from '@/lib/plan/timezone'

export const runtime = 'nodejs'

/** Monday of the signed-in athlete's current week, in their own time zone. */
async function currentWeek(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  request: Request
) {
  const cookieTz = tzFromCookieHeader(request.headers.get('cookie'))
  return mondayOf(await getAthleteToday(supabase, userId, new Date(), cookieTz))
}

/**
 * GET /api/plan/replan/recommendation
 * The weekly recommendation stored by the scheduled run for the athlete's current week:
 * `{ run: { weekStart, preview, seen } | null }`. Only a succeeded run (or a gave_up run that still
 * holds the rule-based fallback preview) is returned. Read with the athlete's own client (RLS).
 * Nothing is applied: the preview goes through the normal review and apply flow.
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const weekStart = await currentWeek(supabase, user.id, request)
  const { data, error } = await supabase
    .from('weekly_agent_runs')
    .select('week_start, status, preview, seen_at')
    .eq('user_id', user.id)
    .eq('week_start', weekStart)
    .in('status', ['succeeded', 'gave_up'])
    .maybeSingle()
  if (error) {
    // Migration 029 not applied yet (or a transient error): behave as "nothing to show".
    console.error('[plan/replan/recommendation] read failed', error.message)
    return NextResponse.json({ run: null }, { headers: { 'Cache-Control': 'no-store' } })
  }
  const run =
    data && data.preview
      ? { weekStart: data.week_start, preview: data.preview, seen: data.seen_at != null }
      : null
  return NextResponse.json({ run }, { headers: { 'Cache-Control': 'no-store' } })
}

/** POST /api/plan/replan/recommendation: marks the current week's recommendation as seen. */
export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const weekStart = await currentWeek(supabase, user.id, request)
  const { error } = await supabase
    .from('weekly_agent_runs')
    .update({ seen_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .eq('week_start', weekStart)
    .is('seen_at', null)
  if (error) {
    console.error('[plan/replan/recommendation] mark seen failed', error.message)
    return NextResponse.json({ error: 'Could not update' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
