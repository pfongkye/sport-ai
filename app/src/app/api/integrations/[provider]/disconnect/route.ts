import { NextResponse } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { getConnector } from '@/lib/integrations/connectors/registry'
import { deleteConnection, getSession } from '@/lib/integrations/connectors/tokens'

export const runtime = 'nodejs'

/** POST /api/integrations/{garmin|coros}/disconnect: delete the stored tokens, keep imported activities. */
export async function POST(_request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: id } = await params
  const provider = getConnector(id)
  if (!provider) return NextResponse.json({ error: 'Unknown connector' }, { status: 404 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Tell the provider first (best effort: the token may already be dead), then forget the tokens.
  if (provider.revoke) {
    try {
      await provider.revoke(await getSession(await createAdminClient(), user.id, provider))
    } catch (err) {
      console.error(`[connectors/${provider.id}/disconnect] revoke failed`, err)
    }
  }
  try {
    await deleteConnection(supabase, user.id, provider.id)
    return NextResponse.json({ disconnected: true })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to disconnect' }, { status: 500 })
  }
}
