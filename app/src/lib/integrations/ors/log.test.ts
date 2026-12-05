import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { logSuggestFailure } from './log'
import { warnOrsAuth, resetOrsAuthWarning } from './auth-warning'

const ctx = (stage: 'directions' | 'cache_insert' = 'directions') => ({
  userId: 'u1',
  distanceKm: 8,
  terrain: 'flat',
  trace: { stage, startSource: 'home' as const },
  startedAt: Date.now() - 50,
})

let errSpy: ReturnType<typeof vi.spyOn>
let warnSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  resetOrsAuthWarning()
})
afterEach(() => vi.restoreAllMocks())

describe('logSuggestFailure', () => {
  it('logs ORS 5xx as ERROR with upstream details', () => {
    const err = Object.assign(new Error('ORS_UNAVAILABLE', { cause: 'boom?api_key=SECRET' }), {
      upstreamStatus: 503,
    })
    logSuggestFailure(err, ctx())
    const line = JSON.parse(errSpy.mock.calls[0][0] as string)
    expect(line).toMatchObject({
      severity: 'ERROR',
      event: 'route_suggest_failed',
      stage: 'directions',
      status: 502,
      sentinel: 'ORS_UNAVAILABLE',
      upstreamStatus: 503,
      startSource: 'home',
      distanceKm: 8,
      terrain: 'flat',
      userId: 'u1',
    })
    expect(line.elapsedMs).toBeGreaterThanOrEqual(0)
    expect(JSON.stringify(line)).not.toContain('SECRET')
    expect(line.stack).toBeUndefined()
  })

  it('logs expected 4xx as WARNING', () => {
    logSuggestFailure(new Error('ORS_NO_ROUTE'), ctx())
    expect(errSpy).not.toHaveBeenCalled()
    expect(JSON.parse(warnSpy.mock.calls[0][0] as string)).toMatchObject({
      severity: 'WARNING',
      status: 422,
    })
  })

  it('logs DB insert failure with code and stack', () => {
    const err = new Error('Failed to save suggested route: relation does not exist', {
      cause: { code: '42P01', message: 'relation "public.suggested_routes" does not exist' },
    })
    logSuggestFailure(err, ctx('cache_insert'))
    const line = JSON.parse(errSpy.mock.calls[0][0] as string)
    expect(line).toMatchObject({ stage: 'cache_insert', status: 500, sentinel: null })
    expect(line.db.code).toBe('42P01')
    expect(line.stack).toBeDefined()
  })
})

describe('warnOrsAuth', () => {
  it('warns once per process, naming the env var', () => {
    warnOrsAuth('missing')
    warnOrsAuth('rejected', 401)
    expect(errSpy).toHaveBeenCalledTimes(1)
    const line = JSON.parse(errSpy.mock.calls[0][0] as string)
    expect(line.event).toBe('ors_auth_problem')
    expect(line.message).toContain('ORS_API_KEY')
  })
})
