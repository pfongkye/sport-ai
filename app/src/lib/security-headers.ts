/**
 * HTTP security headers sent on every response (see next.config.ts).
 *
 * The CSP is deliberately limited to directives that cannot break the page.
 * No script-src/style-src/connect-src/img-src: layout.tsx has an inline theme
 * init script and the browser talks to Supabase and map tile origins. A full
 * CSP needs nonces and a browser check (follow-up).
 */
export const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  // Ignored over plain http (local docker compose), applies on Cloud Run https.
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  // geolocation: route suggester and home location; camera: meal photo capture;
  // microphone: voice recorder (use-recorder.ts).
  {
    key: 'Permissions-Policy',
    value: 'geolocation=(self), camera=(self), microphone=(self), payment=(), usb=()',
  },
]
