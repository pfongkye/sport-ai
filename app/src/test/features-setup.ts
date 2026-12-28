import { vi } from 'vitest'

/**
 * Module access reads the `feature_access` table. Unit tests of the handlers do not have one, so by default
 * every module is on for the emails in TEST_FEATURE_EMAILS and off for everyone else. The tests of the real
 * implementation (features/server.test.ts, api/feature-gating.test.ts) call `vi.unmock` first.
 */
vi.mock('@/lib/features/server', () => {
  const listed = (email: string | null | undefined) =>
    !!email &&
    (process.env.TEST_FEATURE_EMAILS ?? '')
      .split(/[,\s]+/)
      .map((e) => e.toLowerCase())
      .filter(Boolean)
      .includes(email.trim().toLowerCase())
  return {
    normalizeEmail: (e: string) => e.trim().toLowerCase(),
    dbGrantedFeatures: async (email: string) => new Set(listed(email) ? ['routes', 'nutrition'] : []),
    isFeatureEnabled: async (_f: string, email: string | null | undefined) => listed(email),
    enabledFeatures: async (email: string | null | undefined) => ({ routes: listed(email), nutrition: listed(email) }),
  }
})
