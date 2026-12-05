import { describe, it, expect, vi, afterEach } from 'vitest'
import { describeError, log, redactSecrets, truncate, UPSTREAM_BODY_MAX } from './log'

afterEach(() => vi.restoreAllMocks())

describe('redactSecrets', () => {
  it('masks api_key query params', () => {
    const out = redactSecrets('GET https://x.org/geocode?text=a&api_key=SECRET123&size=1')
    expect(out).not.toContain('SECRET123')
    expect(out).toContain('api_key=[redacted]&size=1')
  })
  it('masks Authorization values', () => {
    expect(redactSecrets('{"Authorization":"abc.def"}')).not.toContain('abc.def')
    expect(redactSecrets('authorization: Bearer tok.en-1')).not.toContain('tok.en-1')
    expect(redactSecrets('sent Bearer tok.en-2 here')).not.toContain('tok.en-2')
  })
})

describe('truncate', () => {
  it('cuts long text and marks it', () => {
    const out = truncate('x'.repeat(1000))
    expect(out.startsWith('x'.repeat(UPSTREAM_BODY_MAX))).toBe(true)
    expect(out.endsWith('[truncated]')).toBe(true)
    expect(out.length).toBeLessThan(UPSTREAM_BODY_MAX + 20)
  })
  it('keeps short text and redacts', () => {
    expect(truncate('ok')).toBe('ok')
    expect(truncate('?api_key=abc')).toBe('?api_key=[redacted]')
  })
})

describe('describeError', () => {
  it('reports upstream status/body for sentinel errors without a stack', () => {
    const err = Object.assign(new Error('ORS_UNAVAILABLE', { cause: 'y'.repeat(900) }), {
      upstreamStatus: 503,
    })
    const out = describeError(err, true)
    expect(out.upstreamStatus).toBe(503)
    expect((out.upstreamBody as string).length).toBeLessThan(330)
    expect(out.stack).toBeUndefined()
  })
  it('reports Postgres fields and a stack for unexpected errors', () => {
    const err = new Error('Failed to save', {
      cause: { code: '42P01', message: 'relation "suggested_routes" does not exist', hint: 'h' },
    })
    const out = describeError(err, false)
    expect(out.db).toMatchObject({ code: '42P01' })
    expect(typeof out.stack).toBe('string')
  })
})

describe('log', () => {
  it('writes one JSON line with severity', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    log('ERROR', 'evt', 'msg', { a: 1 })
    expect(JSON.parse(spy.mock.calls[0][0] as string)).toEqual({
      severity: 'ERROR',
      event: 'evt',
      message: 'msg',
      a: 1,
    })
  })
  it('uses console.warn for WARNING', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    log('WARNING', 'evt', 'm')
    expect(JSON.parse(spy.mock.calls[0][0] as string).severity).toBe('WARNING')
  })
})
