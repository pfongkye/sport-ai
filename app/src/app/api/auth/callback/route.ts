import { NextResponse } from 'next/server'
import { createClient, createAdminClient } from '@/lib/supabase/server'
import { isEmailAllowed } from '@/lib/auth/allow-list'
import { resolvePublicOrigin } from '@/lib/public-origin'
import { safeNextPath } from '@/lib/auth/safe-next'

/**
 * OAuth callback handler.
 * Supabase redirects here after social login.
 * Exchanges the code for a session, then redirects to the app.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const next = safeNextPath(searchParams.get('next'))
  const origin = resolvePublicOrigin(request.headers, request.url)

  if (code) {
    const supabase = await createClient()
    const { error } = await supabase.auth.exchangeCodeForSession(code)

    if (error) {
      console.error('[auth/callback] exchangeCodeForSession failed:', {
        message: error.message,
        status: error.status,
        code: error.code,
      })
    }

    if (!error) {
      // Check if user has completed onboarding
      const {
        data: { user },
      } = await supabase.auth.getUser()

      // Allow-list gate: reject emails not on the allow-list. The session was
      // just created by exchangeCodeForSession, so we must tear it down — sign
      // out (clears the cookie) AND delete the freshly-created auth.users row so
      // no orphaned account/profile lingers for a rejected sign-in.
      if (user && !(await isEmailAllowed(user.email))) {
        console.warn('[auth/callback] rejected sign-in — not on allow-list:', user.email)
        await supabase.auth.signOut()
        try {
          const admin = await createAdminClient()
          await admin.auth.admin.deleteUser(user.id)
        } catch (delErr) {
          console.error('[auth/callback] failed to delete rejected user', delErr)
        }
        return NextResponse.redirect(`${origin}/login?error=not_allowed`)
      }

      if (user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('display_name, primary_goal')
          .eq('id', user.id)
          .single()

        // New user or incomplete profile → onboarding
        if (!profile?.display_name || !profile?.primary_goal) {
          return NextResponse.redirect(`${origin}/onboarding`)
        }
      }

      return NextResponse.redirect(`${origin}${next}`)
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`)
}
