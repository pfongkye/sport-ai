import { NextResponse } from 'next/server'
import { apiError } from '@/lib/i18n/api-error'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { buildAccountExport } from '@/lib/account/full-export'

export const runtime = 'nodejs'

/**
 * GET /api/account/export
 * JSON download of all the signed-in athlete's data (account-deletion spec, Req 6, task 5).
 * The user id and email come from the session. Tables are read with the cookie client where the
 * athlete has SELECT and with the service role (filtered on the session user id) for server-only
 * tables and columns; see TABLE_SPECS. Files are listed with 15 minute signed links, never streamed.
 *
 * Logs carry the user id, table names, row counts and error codes only (Req 4.1).
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let result
  try {
    result = await buildAccountExport(
      { supabase, admin: await createAdminClient() },
      { id: user.id, email: user.email ?? null }
    )
  } catch {
    result = { ok: false as const, stage: 'setup', code: null }
  }
  if (!result.ok) {
    console.error('[account/export] failed', {
      userId: user.id,
      stage: result.stage,
      code: result.code,
    })
    return apiError('api.accountExportFailed', 500)
  }

  const { data } = result
  console.info('[account/export] ok', {
    userId: user.id,
    counts: Object.fromEntries(Object.entries(data.tables).map(([t, rows]) => [t, rows.length])),
    files: data.files.length,
    truncated: Object.keys(data.truncated),
  })
  return new NextResponse(JSON.stringify(data, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="sport-ai-account-${data.exported_at.slice(0, 10)}.json"`,
      'Cache-Control': 'no-store',
    },
  })
}
