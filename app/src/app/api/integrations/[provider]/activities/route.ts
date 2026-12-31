import { NextResponse } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { getConnector } from '@/lib/integrations/connectors/registry'
import { listConnectorActivities } from '@/lib/integrations/connectors/sync'
import { connectorErrorResponse } from '@/lib/integrations/connectors/errors'

export const runtime = 'nodejs'
export const maxDuration = 60

/** GET /api/integrations/{garmin|coros}/activities?limit=30: recent activities with an `alreadyImported` flag. */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: id } = await params
  const provider = getConnector(id)
  if (!provider) return NextResponse.json({ error: 'Unknown connector' }, { status: 404 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const limit = Math.min(Number(new URL(request.url).searchParams.get('limit')) || 30, 100)
  try {
    const activities = await listConnectorActivities(await createAdminClient(), user.id, provider, { limit })
    return NextResponse.json({ activities })
  } catch (err) {
    const { status, message } = connectorErrorResponse(provider.name, err)
    return NextResponse.json({ error: message }, { status })
  }
}
