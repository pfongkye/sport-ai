import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildComparison } from '@/lib/activities/compare/build'
import { loadComparison, readCompareSettings } from '@/lib/activities/compare/load'

export const runtime = 'nodejs'

/**
 * GET /api/activities/compare?ids=a,b,c
 * The first id is the reference run (the one the athlete came from). 2 to 6 different runs.
 * Deterministic: no model is called.
 */
export async function GET(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',')
  const settings = await readCompareSettings(supabase, user.id, request)
  const loaded = await loadComparison(supabase, user.id, ids, settings.tz)
  if (!loaded.ok) return NextResponse.json({ error: loaded.error }, { status: loaded.status })
  return NextResponse.json(buildComparison(loaded.inputs, { units: settings.units, locale: settings.locale }))
}
