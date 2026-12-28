import { describe, it, expect, vi, afterEach } from 'vitest'

vi.mock('@/lib/i18n/api-error', async () => {
  const { NextResponse } = await import('next/server')
  return { apiError: async (key: string, status: number) => NextResponse.json({ error: key }, { status }) }
})
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND')
  },
}))

import { requireFeature, requireFeaturePage } from './guard'

// features/server is answered by src/test/features-setup.ts from TEST_FEATURE_EMAILS.
afterEach(() => vi.unstubAllEnvs())

describe('guards', () => {
  it('API guard answers 404 when the email has no grant and null when it has', async () => {
    vi.stubEnv('TEST_FEATURE_EMAILS', 'a@x.com')
    expect((await requireFeature('nutrition', 'b@x.com'))?.status).toBe(404)
    expect(await requireFeature('nutrition', 'A@x.com')).toBeNull()
  })
  it('API guard answers 404 when nobody has a grant', async () => {
    vi.stubEnv('TEST_FEATURE_EMAILS', '')
    expect((await requireFeature('nutrition', 'a@x.com'))?.status).toBe(404)
  })
  it('page guard calls notFound when off and passes when on', async () => {
    vi.stubEnv('TEST_FEATURE_EMAILS', 'a@x.com')
    await expect(requireFeaturePage('routes', 'b@x.com')).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(requireFeaturePage('routes', 'a@x.com')).resolves.toBeUndefined()
  })
})
