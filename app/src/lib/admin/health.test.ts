import { describe, it, expect } from 'vitest'
import { summarizeStrava, summarizeWeekly, LIST_LIMIT, type EventRow, type RunRow } from './health'

const run = (over: Partial<RunRow>): RunRow => ({
  user_id: 'u1',
  status: 'succeeded',
  attempts: 1,
  last_error: null,
  updated_at: '2026-05-04T10:00:00Z',
  week_start: '2026-05-04',
  ...over,
})
const ev = (over: Partial<EventRow>): EventRow => ({
  id: 1,
  object_type: 'activity',
  aspect_type: 'create',
  received_at: '2026-05-04T10:00:00Z',
  processed_at: '2026-05-04T10:00:05Z',
  attempts: 1,
  last_error: null,
  ...over,
})

describe('summarizeWeekly', () => {
  it('counts every status and reports zero for the missing ones', () => {
    const s = summarizeWeekly([run({}), run({ user_id: 'u2', status: 'failed' }), run({ user_id: 'u3', status: 'gave_up' }), run({ user_id: 'u4', status: 'failed' })])
    expect(s.total).toBe(4)
    expect(s.counts).toEqual({ pending: 0, running: 0, succeeded: 1, failed: 2, gave_up: 1 })
  })
  it('lists only failed and gave-up runs, newest first, with a clipped single-line error', () => {
    const s = summarizeWeekly([
      run({ user_id: 'old', status: 'failed', updated_at: '2026-05-01T00:00:00Z', last_error: 'a' }),
      run({ user_id: 'new', status: 'gave_up', updated_at: '2026-05-03T00:00:00Z', last_error: `line1\n  line2 ${'x'.repeat(400)}` }),
      run({ user_id: 'fine', status: 'succeeded', updated_at: '2026-05-05T00:00:00Z' }),
    ])
    expect(s.problems.map((p) => p.userId)).toEqual(['new', 'old'])
    expect(s.problems[0].error).toHaveLength(200)
    expect(s.problems[0].error).not.toContain('\n')
    expect(s.lastUpdateAt).toBe('2026-05-05T00:00:00Z')
  })
  it('caps the list and handles no rows', () => {
    const many = Array.from({ length: 25 }, (_, i) => run({ user_id: `u${i}`, status: 'failed', updated_at: `2026-05-0${(i % 9) + 1}T00:00:00Z` }))
    expect(summarizeWeekly(many).problems).toHaveLength(LIST_LIMIT)
    expect(summarizeWeekly([])).toEqual({ total: 0, counts: { pending: 0, running: 0, succeeded: 0, failed: 0, gave_up: 0 }, lastUpdateAt: null, problems: [] })
  })
})

describe('summarizeStrava', () => {
  const now = Date.parse('2026-05-04T12:00:00Z')
  it('counts processed, pending and pending with errors, and the age of the oldest pending event', () => {
    const s = summarizeStrava(
      [
        ev({ id: 1 }),
        ev({ id: 2, processed_at: null, received_at: '2026-05-04T11:00:00Z' }),
        ev({ id: 3, processed_at: null, received_at: '2026-05-04T09:00:00Z', last_error: 'boom', attempts: 3 }),
      ],
      now
    )
    expect(s).toMatchObject({ total: 3, processed: 1, pending: 2, withErrors: 1, oldestPendingMs: 3 * 3600_000 })
    expect(s.errors).toEqual([{ id: 3, kind: 'activity create', attempts: 3, error: 'boom', at: '2026-05-04T09:00:00Z' }])
  })
  it('a processed event that kept an old error is not reported', () => {
    expect(summarizeStrava([ev({ last_error: 'retried then ok' })], now).errors).toEqual([])
  })
  it('has no oldest pending when nothing is pending, and handles no rows', () => {
    expect(summarizeStrava([ev({})], now).oldestPendingMs).toBeNull()
    expect(summarizeStrava([], now)).toEqual({ total: 0, processed: 0, pending: 0, withErrors: 0, oldestPendingMs: null, errors: [] })
  })
})
