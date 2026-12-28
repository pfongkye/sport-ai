import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { deleteSession } from '@/lib/plan/delete-session'
import { editSession } from '@/lib/plan/edit-session'
import { getAthleteTimezone } from '@/lib/plan/session-guard'
import { localDateInTz } from '@/lib/plan/dates'
import { tzFromCookieHeader } from '@/lib/plan/timezone'

export const runtime = 'nodejs'

/**
 * DELETE /api/plan/sessions/[id]
 * Deletes one planned session owned by the caller (not completed). 404 for unknown or
 * someone else's id, 409 for a completed session.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const result = await deleteSession(supabase, user.id, id)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ sessionId: result.sessionId, date: result.date })
}

/**
 * PATCH /api/plan/sessions/[id]
 * Body: any of { title, description, sportType, targetDistanceM, targetDurationS, targetHrZone }. A missing key stays as it is; null or blank
 * clears a title, description or target; sportType is run, football, gym, cycle or other;
 * distance in metres (1 to 250000), duration in seconds (1 to 86400), heart rate zone 1 to 5.
 * Edits one UPCOMING session (pending or moved, not completed) owned by the caller: 400 for an
 * invalid body, 404 for an unknown or someone else's id, 409 for a past, completed or skipped session.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { id } = await params
  const tz = await getAthleteTimezone(supabase, user.id, tzFromCookieHeader(request.headers.get('cookie')))
  const today = localDateInTz(new Date(), tz)
  const result = await editSession(supabase, user.id, id, body, today, tz)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({
    sessionId: result.sessionId,
    sportType: result.sportType,
    title: result.title,
    description: result.description,
    targetDistanceM: result.targetDistanceM,
    targetDurationS: result.targetDurationS,
    targetHrZone: result.targetHrZone,
    completed: result.completed,
  })
}
