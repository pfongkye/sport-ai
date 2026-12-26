import type { NextConfig } from 'next'
import { securityHeaders } from './src/lib/security-headers'

/**
 * allowedDevOrigins: hosts allowed to request Next.js dev resources (/_next/*).
 * Next.js blocks cross-origin dev-resource requests by default, which breaks
 * tunneled access (ngrok) with 403s on chunk/HMR requests.
 *
 * We allow:
 *  - localhost (default dev)
 *  - any *.ngrok-free.app / *.ngrok.app / *.ngrok.io host (mobile testing)
 *  - anything listed in NEXT_ALLOWED_DEV_ORIGINS (comma-separated), so the
 *    ngrok-sync script can inject the exact rotating app host if needed.
 */
const extraOrigins = (process.env.NEXT_ALLOWED_DEV_ORIGINS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const nextConfig: NextConfig = {
  // Emit a self-contained production server (.next/standalone/server.js).
  // Required by the Dockerfile `runner` stage and the Cloud Run image — without
  // this the standalone output does not exist and the prod image fails to boot.
  output: 'standalone',
  poweredByHeader: false,
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }]
  },
  allowedDevOrigins: [
    'localhost',
    '127.0.0.1',
    '*.ngrok-free.app',
    '*.ngrok.app',
    '*.ngrok.io',
    ...extraOrigins,
  ],
}

export default nextConfig
