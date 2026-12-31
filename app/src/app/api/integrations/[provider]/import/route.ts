import { NextResponse } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { getConnector } from '@/lib/integrations/connectors/registry'
import { importConnectorActivities } from '@/lib/integrations/connectors/sync'
import { connectorErrorResponse } from '@/lib/integrations/connectors/errors'

export const runtime = 'nodejs'
export const maxDuration = 60

/**
 * POST /api/integrations/{garmin|coros}/import
 * Body (optional): { activityIds?: string[], limit?: number }. Without ids, imports the most recent
 * `limit` (default 10). Duplicates are skipped (dedup by external_id).
 */
export async function POST(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: id } = await params
  const provider = getConnector(id)
  if (!provider) return NextResponse.json({ error: 'Unknown connector' }, { status: 404 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { activityIds?: unknown; limit?: unknown } = {}
  try {
    body = await request.json()
  } catch {
    // empty body: import the recent ones
  }
  const activityIds = Array.isArray(body.activityIds)
    ? body.activityIds.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length < 100)
    : undefined
  const limit = typeof body.limit === 'number' ? body.limit : undefined

  try {
    const result = await importConnectorActivities(await createAdminClient(), user.id, provider, { activityIds, limit })
    return NextResponse.json(result, { status: result.imported > 0 ? 201 : 200 })
  } catch (err) {
    const { status, message } = connectorErrorResponse(provider.name, err)
    return NextResponse.json({ error: message }, { status })
  }
}
