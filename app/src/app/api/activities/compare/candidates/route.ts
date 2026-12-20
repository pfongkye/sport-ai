import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { listCandidates, readCompareSettings } from '@/lib/activities/compare/load'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** GET /api/activities/compare/candidates?activityId=... : recent runs to compare the reference run with. `include` (comma separated ids) adds runs older than the window. */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const activityId = new URL(request.url).searchParams.get('activityId') ?? ''
  if (!UUID.test(activityId)) return NextResponse.json({ error: 'Invalid activityId' }, { status: 400 })
  const settings = await readCompareSettings(supabase, user.id, request)
  const include = (new URL(request.url).searchParams.get('include') ?? '').split(',').filter(Boolean)
  const result = await listCandidates(supabase, user.id, activityId, settings.tz, undefined, include)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json({ reference: result.reference, candidates: result.candidates, units: settings.units })
}
