import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

vi.mock('@/lib/i18n/api-error', () => ({
  apiError: async (key: string, status: number, extra?: object) => NextResponse.json({ error: key, ...extra }, { status }),
  apiT: async (key: string) => key,
}))

import { classifyProviderError, providerErrorResponse, providerErrorText } from './provider-errors'

const api = (statusCode: number, responseBody = '', message = 'API call failed') => Object.assign(new Error(message), { statusCode, responseBody })

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('classifyProviderError', () => {
  it.each([
    [api(401, '{"error":{"message":"Incorrect API key provided"}}'), 'auth'],
    [api(403), 'auth'],
    [api(429, '{"error":{"code":"rate_limit_exceeded"}}'), 'rate_limit'],
    [api(429, '{"error":{"code":"insufficient_quota","message":"You exceeded your current quota"}}'), 'quota'],
    [api(402, 'Payment Required'), 'quota'],
    [api(400, 'Your credit balance is too low to access the API'), 'quota'],
    [api(404, '{"error":{"message":"The model `gpt-9` does not exist"}}'), 'model'],
    [api(400, 'model not found: foo'), 'model'],
    [api(500), 'unavailable'],
    [api(503, 'overloaded'), 'unavailable'],
    [new Error('fetch failed'), 'unavailable'],
    [Object.assign(new Error('x'), { code: 'ECONNRESET' }), 'unavailable'],
    [new Error('something odd'), 'unknown'],
    [api(400, 'invalid request'), 'unknown'],
    ['a string', 'unknown'],
    [null, 'unknown'],
  ])('%#', (err, kind) => {
    expect(classifyProviderError(err).kind).toBe(kind)
  })

  it('reads the status from the cause and from the retry lastError', () => {
    expect(classifyProviderError(new Error('wrapped', { cause: api(401) }))).toEqual({ kind: 'auth', status: 401 })
    expect(classifyProviderError(Object.assign(new Error('Failed after 3 attempts'), { lastError: api(429) })).kind).toBe('rate_limit')
  })

  it('prefers quota over rate limit when a 429 says the quota is gone', () => {
    expect(classifyProviderError(api(429, 'insufficient_quota')).kind).toBe('quota')
  })
})

describe('providerErrorResponse', () => {
  it('answers 429 for a rate limit and 502 for the rest, with a code and no raw text', async () => {
    const rate = await providerErrorResponse(api(429, 'rate_limit'), 'test')
    expect(rate.status).toBe(429)
    expect(await rate.json()).toEqual({ error: 'api.aiProviderRateLimit', code: 'provider_rate_limit' })
    const quota = await providerErrorResponse(api(402, 'sk-secret-1234 leaked in body'), 'test')
    expect(quota.status).toBe(502)
    const body = JSON.stringify(await quota.json())
    expect(body).toContain('api.aiProviderQuota')
    expect(body).not.toContain('sk-secret')
  })

  it('logs only the kind and the status', async () => {
    await providerErrorResponse(api(401, 'Incorrect API key provided: sk-secret-1234'), 'ai/chat')
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    expect(logged).toContain('auth')
    expect(logged).toContain('401')
    expect(logged).not.toContain('sk-secret')
  })

  it('falls back to a generic message for an unknown failure', async () => {
    expect((await (await providerErrorResponse(new Error('boom'), 'test')).json()).error).toBe('api.aiProviderFailed')
  })
})

describe('providerErrorText', () => {
  it('returns the translated sentence for a stream that already started', async () => {
    expect(await providerErrorText(api(401), 'test')).toBe('api.aiProviderAuth')
  })
})
