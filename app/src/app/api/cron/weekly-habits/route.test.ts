import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const run = vi.fn()
vi.mock('@/lib/plan/weekly-run-service', () => ({ runWeeklyHabits: () => run() }))

import { POST } from './route'

const call = (auth?: string) =>
  POST(
    new Request('http://x/api/cron/weekly-habits', {
      method: 'POST',
      headers: auth ? { authorization: auth } : {},
    })
  )

beforeEach(() => {
  process.env.CRON_SECRET = 's3cret-value'
  run.mockReset().mockResolvedValue({ processed: 1, succeeded: 1, failed: 0, gaveUp: 0, skipped: 0 })
})
afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('POST /api/cron/weekly-habits', () => {
  it('401 without a token and never runs', async () => {
    expect((await call()).status).toBe(401)
    expect(run).not.toHaveBeenCalled()
  })

  it('401 with a wrong token or a wrong scheme', async () => {
    expect((await call('Bearer nope')).status).toBe(401)
    expect((await call('Bearer s3cret-value-and-more')).status).toBe(401)
    expect((await call('Basic s3cret-value')).status).toBe(401)
    expect(run).not.toHaveBeenCalled()
  })

  it('503 when CRON_SECRET is not set, even with a token', async () => {
    delete process.env.CRON_SECRET
    expect((await call('Bearer anything')).status).toBe(503)
    expect((await call()).status).toBe(503)
    expect(run).not.toHaveBeenCalled()
  })

  it('200 with the summary on the happy path', async () => {
    const res = await call('Bearer s3cret-value')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ processed: 1, succeeded: 1, failed: 0, gaveUp: 0, skipped: 0 })
  })

  it('500 when the service throws, without leaking the error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    run.mockRejectedValue(new Error('db password is hunter2'))
    const res = await call('Bearer s3cret-value')
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('hunter2')
  })
})
