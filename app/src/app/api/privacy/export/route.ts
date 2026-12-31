import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { createClient } from '@/lib/supabase/server'
import { buildHealthExport } from '@/lib/privacy/export'

export const runtime = 'nodejs'

/**
 * GET /api/privacy/export
 * JSON download of the signed-in athlete's health data (spec athlete-profile-body-map, Req 7.5):
 * profile fields, athlete_metrics rows and health_consents rows. Read with the caller's client
 * (RLS). The user id comes from the session.
 *
 * Logs carry the user id and row counts only (Req 7.6), never values.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const result = await buildHealthExport(supabase, user.id)
  if (!result.ok) {
    console.error('[privacy/export] failed', { userId: user.id, code: result.code })
    return apiError('api.privacyExportFailed', 500)
  }

  const { data } = result
  console.info('[privacy/export] ok', {
    userId: user.id,
    metrics: data.athlete_metrics.length,
    consents: data.health_consents.length,
  })
  return new NextResponse(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="sport-ai-health-data-${data.exported_at.slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    },
  })
}
