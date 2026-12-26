import { describe, it, expect } from 'vitest'
import nextConfig from '../../next.config'
import { securityHeaders } from './security-headers'

const get = (name: string) => securityHeaders.find((h) => h.key === name)?.value

describe('securityHeaders', () => {
  it('sets the basic hardening headers', () => {
    expect(get('X-Content-Type-Options')).toBe('nosniff')
    expect(get('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    expect(get('X-Frame-Options')).toBe('DENY')
    expect(get('Strict-Transport-Security')).toBe('max-age=63072000; includeSubDomains')
  })

  it('uses a CSP with only directives that cannot break the app', () => {
    const csp = get('Content-Security-Policy')
    expect(csp).toBe("frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'")
    // The inline theme script in layout.tsx and the maplibre/supabase origins forbid these.
    for (const d of ['script-src', 'style-src', 'connect-src', 'img-src', 'default-src']) {
      expect(csp).not.toContain(d)
    }
  })

  it('keeps geolocation, camera and microphone for self and disables the rest', () => {
    const pp = get('Permissions-Policy')!
    expect(pp).toContain('geolocation=(self)')
    expect(pp).toContain('camera=(self)')
    expect(pp).toContain('microphone=(self)')
    expect(pp).toContain('payment=()')
    expect(pp).toContain('usb=()')
  })
})

describe('next.config', () => {
  it('serves the headers on every path and hides X-Powered-By', async () => {
    expect(nextConfig.poweredByHeader).toBe(false)
    const rules = await nextConfig.headers!()
    expect(rules).toEqual([{ source: '/(.*)', headers: securityHeaders }])
  })
})
