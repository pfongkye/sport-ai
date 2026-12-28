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

vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: async () => ({ from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }) }) }),
}))

import { requireFeature, requireFeaturePage } from './guard'

afterEach(() => vi.unstubAllEnvs())

describe('requireFeature', () => {
  it('answers 404 when the email is not listed', async () => {
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', 'a@x.com')
    const res = await requireFeature('nutrition', 'b@x.com')
    expect(res?.status).toBe(404)
  })
  it('answers 404 when the list is unset', async () => {
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', '')
    expect((await requireFeature('nutrition', 'a@x.com'))?.status).toBe(404)
  })
  it('returns null for a listed email', async () => {
    vi.stubEnv('FEATURE_NUTRITION_EMAILS', 'a@x.com')
    expect(await requireFeature('nutrition', 'A@x.com')).toBeNull()
  })
  it('page guard calls notFound when off and passes when on', async () => {
    vi.stubEnv('FEATURE_ROUTES_EMAILS', 'a@x.com')
    await expect(requireFeaturePage('routes', 'b@x.com')).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(requireFeaturePage('routes', 'a@x.com')).resolves.toBeUndefined()
  })
})
