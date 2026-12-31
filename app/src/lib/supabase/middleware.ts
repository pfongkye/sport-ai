import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import type { Database } from '@/types/database'
import { SUPABASE_SERVER_URL, SUPABASE_ANON_KEY, SUPABASE_STORAGE_KEY } from './config'
import { isEmailAllowed } from '@/lib/auth/allow-list'
import { resolvePublicOrigin } from '@/lib/public-origin'

/**
 * Refreshes the Supabase auth session in middleware.
 * Must be called in middleware.ts to keep session alive.
 */
export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient<Database>(
    SUPABASE_SERVER_URL,
    SUPABASE_ANON_KEY,
    {
      auth: {
        storageKey: SUPABASE_STORAGE_KEY,
        flowType: 'pkce',
      },
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Refresh session — do not remove, important for Server Components
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const { pathname } = request.nextUrl

  // Disabled account (banned in the admin portal): stop an existing session at once, API included.
  if (user?.banned_until && Date.parse(user.banned_until) > Date.now()) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ error: 'Account disabled' }, { status: 403 })
    }
    // Stay on the login page (it shows the message) instead of bouncing to the dashboard and back.
    if (pathname.startsWith('/login')) return supabaseResponse
    await supabase.auth.signOut()
    const url = new URL('/login', resolvePublicOrigin(request.headers, request.url))
    url.searchParams.set('error', 'account_disabled')
    const redirect = NextResponse.redirect(url)
    // Carry the cookies signOut cleared, otherwise the browser keeps the session.
    supabaseResponse.cookies.getAll().forEach((c) => redirect.cookies.set(c))
    return redirect
  }

  // Behind a proxy/tunnel (ngrok), request.nextUrl may carry the internal host
  // (localhost:3000) instead of the public one. Build redirect URLs against the
  // forwarded host so we don't bounce users off the tunnel back to localhost.
  const redirectTo = (path: string) => {
    const url = new URL(path, resolvePublicOrigin(request.headers, request.url))
    return url
  }

  // Static / public assets — never gate these behind auth.
  const isPublicAsset =
    pathname === '/manifest.json' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname.startsWith('/icons/') ||
    /\.(?:png|jpg|jpeg|gif|webp|svg|ico|json|txt|woff2?|ttf|mjs)$/.test(pathname)

  if (isPublicAsset) {
    return supabaseResponse
  }

  // API routes handle their own auth and return JSON (401/403). Never redirect
  // them to the HTML login page — a fetch() would then receive HTML, not JSON.
  if (pathname.startsWith('/api/')) {
    return supabaseResponse
  }

  // Public routes that don't require auth.
  const publicRoutes = ['/login', '/auth/callback', '/account-deleted']
  const isPublicRoute = publicRoutes.some((route) => pathname.startsWith(route))

  // Allow-list re-check: if a signed-in user's email is no longer permitted
  // (e.g. removed from the allow-list), end their session and bounce to login.
  // The callback is the primary gate; this catches existing sessions. We can't
  // delete the user here (anon-key client) — that happens at the callback — but
  // signing out + redirect is enough to lock them out.
  if (user && !isPublicRoute && !(await isEmailAllowed(user.email))) {
    await supabase.auth.signOut()
    const url = redirectTo('/login')
    url.searchParams.set('error', 'not_allowed')
    return NextResponse.redirect(url)
  }

  // Redirect unauthenticated users to login
  if (!user && !isPublicRoute) {
    const url = redirectTo('/login')
    url.searchParams.set('redirectTo', pathname)
    return NextResponse.redirect(url)
  }

  // Redirect authenticated users away from login
  if (user && pathname === '/login') {
    return NextResponse.redirect(redirectTo('/dashboard'))
  }

  // Redirect root to dashboard or login
  if (pathname === '/') {
    return NextResponse.redirect(redirectTo(user ? '/dashboard' : '/login'))
  }

  return supabaseResponse
}
