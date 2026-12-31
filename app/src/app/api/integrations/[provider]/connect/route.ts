import { NextResponse } from 'next/server'
import { randomBytes } from 'crypto'
import { createClient } from '@/lib/supabase/server'
import { getConnector } from '@/lib/integrations/connectors/registry'
import { createPkce } from '@/lib/integrations/connectors/pkce'
import { connectorRedirectUri, resolvePublicOrigin, connectorsPageUrl } from '@/lib/integrations/connectors/urls'

export const runtime = 'nodejs'

/**
 * GET /api/integrations/{garmin|coros}/connect
 * Starts the provider's OAuth flow: sets httpOnly cookies with the CSRF `state` (and the PKCE
 * verifier when the provider uses it), then redirects to the provider's consent screen.
 * This links a data source, it is not a login: the athlete is already signed in. The `strava`
 * folder next to this one is a static route and wins over this dynamic segment.
 */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: id } = await params
  const provider = getConnector(id)
  if (!provider) return NextResponse.json({ error: 'Unknown connector' }, { status: 404 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const origin = resolvePublicOrigin(request)
  if (!provider.isConfigured()) {
    return NextResponse.redirect(connectorsPageUrl(origin, provider.id, 'not_configured'))
  }

  const state = randomBytes(16).toString('hex')
  const pkce = provider.usesPkce ? createPkce() : null
  const res = NextResponse.redirect(
    provider.buildAuthorizeUrl({
      redirectUri: connectorRedirectUri(request, provider.id),
      state,
      codeChallenge: pkce?.challenge,
    })
  )
  const cookie = { httpOnly: true, secure: true, sameSite: 'lax' as const, maxAge: 600, path: '/' }
  res.cookies.set(`${provider.id}_oauth_state`, state, cookie)
  if (pkce) res.cookies.set(`${provider.id}_oauth_verifier`, pkce.verifier, cookie)
  return res
}
