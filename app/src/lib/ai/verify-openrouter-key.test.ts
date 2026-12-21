import { describe, it, expect, vi, afterEach } from 'vitest'
import { verifyOpenRouterKey } from './verify-openrouter-key'

const KEY = 'sk-or-v1-testkey-abcdef'
afterEach(() => vi.unstubAllGlobals())

function stub(impl: () => Promise<unknown>) {
  const f = vi.fn(impl)
  vi.stubGlobal('fetch', f)
  return f
}

describe('verifyOpenRouterKey', () => {
  it('is valid on 2xx and sends the key only to openrouter.ai over https', async () => {
    const f = stub(async () => new Response('{}', { status: 200 }))
    expect(await verifyOpenRouterKey(KEY)).toBe('valid')
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(new URL(url).protocol).toBe('https:')
    expect(new URL(url).hostname).toBe('openrouter.ai')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`)
    expect(init.redirect).toBe('manual')
  })

  it.each([401, 403])('rejects on %i', async (status) => {
    stub(async () => new Response('{}', { status }))
    expect(await verifyOpenRouterKey(KEY)).toBe('rejected')
  })

  it.each([429, 500, 503, 302, 404])('is unavailable on %i', async (status) => {
    stub(async () => new Response('', { status }))
    expect(await verifyOpenRouterKey(KEY)).toBe('unavailable')
  })

  it('is unavailable on network error or timeout and logs nothing', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    stub(async () => {
      throw new DOMException('timeout', 'TimeoutError')
    })
    expect(await verifyOpenRouterKey(KEY)).toBe('unavailable')
    expect(err).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })
})
