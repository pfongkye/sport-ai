/**
 * The `next` path the OAuth callback redirects to after sign-in. Only a same-origin path is allowed:
 * it starts with a single `/` and has no backslash, control character or `//` start (a protocol-relative
 * URL). Anything else falls back to `fallback`. The callback appends the value to its own origin, so a
 * value such as `@evil.example` would otherwise change the host.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/dashboard'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return fallback
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return fallback
  return next
}
