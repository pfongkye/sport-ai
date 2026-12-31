import { NextResponse } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { getConnector } from '@/lib/integrations/connectors/registry'
import { saveConnection } from '@/lib/integrations/connectors/tokens'
import { connectorRedirectUri, resolvePublicOrigin, connectorsPageUrl } from '@/lib/integrations/connectors/urls'

export const runtime = 'nodejs'

function readCookie(request: Request, name: string): string | undefined {
  return request.headers
    .get('cookie')
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`))
    ?.slice(name.length + 1)
}

/**
 * GET /api/integrations/{garmin|coros}/callback
 * The provider redirects here after consent. Verifies the CSRF state cookie, exchanges the code for
 * tokens (with the PKCE verifier when used), stores them encrypted and returns to the Connectors page.
 */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: id } = await params
  const provider = getConnector(id)
  if (!provider) return NextResponse.json({ error: 'Unknown connector' }, { status: 404 })

  const origin = resolvePublicOrigin(request)
  const back = (status: string) => connectorsPageUrl(origin, provider.id, status)
  const clear = (res: NextResponse) => {
    res.cookies.set(`${provider.id}_oauth_state`, '', { path: '/', maxAge: 0 })
    res.cookies.set(`${provider.id}_oauth_verifier`, '', { path: '/', maxAge: 0 })
    return res
  }

  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const state = searchParams.get('state')
  const expectedState = readCookie(request, `${provider.id}_oauth_state`)
  const verifier = readCookie(request, `${provider.id}_oauth_verifier`)

  if (searchParams.get('error')) return clear(NextResponse.redirect(back('denied')))
  if (!code || !state || !expectedState || state !== expectedState || (provider.usesPkce && !verifier)) {
    return clear(NextResponse.redirect(back('invalid_state')))
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return clear(NextResponse.redirect(`${origin}/login`))

  try {
    const tokens = await provider.exchangeCode({
      code,
      redirectUri: connectorRedirectUri(request, provider.id),
      codeVerifier: verifier,
    })
    await saveConnection(await createAdminClient(), user.id, provider.id, tokens)
    return clear(NextResponse.redirect(back('connected')))
  } catch (err) {
    console.error(`[connectors/${provider.id}/callback] token exchange failed`, err)
    return clear(NextResponse.redirect(back('error')))
  }
}
