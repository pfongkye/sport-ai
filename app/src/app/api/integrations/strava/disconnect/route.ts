import { NextResponse } from 'next/server'
import { createAdminClient, createClient } from '@/lib/supabase/server'
import { deleteConnection } from '@/lib/integrations/strava/tokens'
import { deauthorizeStrava, type DeauthorizeResult } from '@/lib/integrations/strava/deauthorize'

export const runtime = 'nodejs'

/**
 * POST /api/integrations/strava/disconnect
 * Revokes the app's access at Strava, then removes the user's stored Strava tokens.
 * Imported activities are kept.
 *
 * A Strava failure never blocks the local disconnect: the tokens are deleted either way and the
 * failure is logged by user id and code only.
 * 200: { disconnected: true, stravaRevoked: boolean, stravaStatus: 'revoked' | 'not_connected' | 'failed', stravaCode?: string }
 */
export async function POST() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let strava: DeauthorizeResult
  try {
    strava = await deauthorizeStrava(await createAdminClient(), user.id)
  } catch {
    // createAdminClient failed (service role key missing). The local disconnect still runs.
    strava = { status: 'failed', code: 'token_unavailable' }
  }
  if (strava.status === 'failed') {
    console.warn('[strava/disconnect] revoke at Strava failed', {
      userId: user.id,
      code: strava.code,
    })
  }

  try {
    await deleteConnection(supabase, user.id)
    return NextResponse.json({
      disconnected: true,
      stravaRevoked: strava.status === 'revoked',
      stravaStatus: strava.status,
      ...(strava.status === 'failed' ? { stravaCode: strava.code } : {}),
    })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to disconnect' },
      { status: 500 }
    )
  }
}
