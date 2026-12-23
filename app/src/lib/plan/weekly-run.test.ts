import { describe, expect, it } from 'vitest'
import {
  BACKOFF_MS,
  MAX_ATTEMPTS,
  currentWeekStart,
  isClaimable,
  isStaleAtCap,
  isDue,
  nextAttemptAt,
  planCoversWeek,
  runStartMs,
  type RunRow,
} from './weekly-run'

const row = (over: Partial<RunRow> = {}): RunRow => ({
  status: 'pending',
  attempts: 0,
  next_attempt_at: null,
  started_at: null,
  ...over,
})

describe('weekly run due time', () => {
  it('is Monday 05:00 in the athlete zone', () => {
    // Monday 2026-10-12, Paris is UTC+2 in October: 05:00 local = 03:00Z
    expect(new Date(runStartMs('2026-10-12', 'Europe/Paris')).toISOString()).toBe(
      '2026-10-12T03:00:00.000Z'
    )
    expect(new Date(runStartMs('2026-10-12', 'America/New_York')).toISOString()).toBe(
      '2026-10-12T09:00:00.000Z'
    )
  })

  it('is due per timezone around Monday 05:00 local', () => {
    const t = new Date('2026-10-12T03:30:00Z')
    expect(isDue(t, 'Europe/Paris')).toBe(true) // 05:30 local
    expect(isDue(t, 'UTC')).toBe(false) // 03:30 local
  })

  it('Sunday night in New York still belongs to the week that started', () => {
    const t = new Date('2026-10-12T03:30:00Z') // Sunday 23:30 in New York
    expect(currentWeekStart(t, 'America/New_York')).toBe('2026-10-05')
    expect(isDue(t, 'America/New_York')).toBe(true)
  })

  it('stays due until the end of Sunday (catch-up after downtime)', () => {
    expect(isDue(new Date('2026-10-14T09:00:00Z'), 'UTC')).toBe(true) // Wednesday
    expect(isDue(new Date('2026-10-18T22:00:00Z'), 'UTC')).toBe(true) // Sunday evening
    expect(currentWeekStart(new Date('2026-10-14T09:00:00Z'), 'UTC')).toBe('2026-10-12')
  })

  it('is not due before 05:00 on Monday, and invalid zones fall back to UTC', () => {
    expect(isDue(new Date('2026-10-12T04:59:00Z'), 'UTC')).toBe(false)
    expect(isDue(new Date('2026-10-12T05:00:00Z'), 'Not/AZone')).toBe(true)
  })
})

describe('backoff', () => {
  const now = new Date('2026-10-12T05:00:00Z')
  it('retries after 15 min, 1 h, 4 h then stops', () => {
    expect(MAX_ATTEMPTS).toBe(4)
    expect(BACKOFF_MS).toEqual([900_000, 3_600_000, 14_400_000])
    expect(nextAttemptAt(1, now)?.toISOString()).toBe('2026-10-12T05:15:00.000Z')
    expect(nextAttemptAt(2, now)?.toISOString()).toBe('2026-10-12T06:00:00.000Z')
    expect(nextAttemptAt(3, now)?.toISOString()).toBe('2026-10-12T09:00:00.000Z')
    expect(nextAttemptAt(4, now)).toBeNull()
  })
})

describe('plan eligibility and claimability', () => {
  it('needs the plan to overlap the week', () => {
    const plan = { start_date: '2026-10-14', end_date: '2026-12-01' }
    expect(planCoversWeek(plan, '2026-10-12')).toBe(true)
    expect(planCoversWeek(plan, '2026-10-05')).toBe(false)
    expect(planCoversWeek(plan, '2026-12-07')).toBe(false)
  })

  const now = new Date('2026-10-12T05:10:00Z')
  it('claims pending rows, and failed rows only once the backoff passed', () => {
    expect(isClaimable(row(), now)).toBe(true)
    expect(
      isClaimable(
        row({ status: 'failed', attempts: 1, next_attempt_at: '2026-10-12T05:15:00Z' }),
        now
      )
    ).toBe(false)
    expect(
      isClaimable(
        row({ status: 'failed', attempts: 1, next_attempt_at: '2026-10-12T05:05:00Z' }),
        now
      )
    ).toBe(true)
  })

  it('never claims finished rows or exhausted attempts', () => {
    expect(isClaimable(row({ status: 'succeeded', attempts: 1 }), now)).toBe(false)
    expect(isClaimable(row({ status: 'gave_up', attempts: 4 }), now)).toBe(false)
    expect(isClaimable(row({ status: 'failed', attempts: 4 }), now)).toBe(false)
  })

  it('reclaims a running row only after the lease expired', () => {
    expect(isClaimable(row({ status: 'running', started_at: '2026-10-12T05:05:00Z' }), now)).toBe(
      false
    )
    expect(isClaimable(row({ status: 'running', started_at: '2026-10-12T04:55:00Z' }), now)).toBe(
      true
    )
  })

  it('does not reclaim a stale running row that used every attempt', () => {
    const stale = row({ status: 'running', attempts: 4, started_at: '2026-10-12T04:55:00Z' })
    expect(isClaimable(stale, now)).toBe(false)
    expect(isStaleAtCap(stale, now)).toBe(true)
    expect(isStaleAtCap({ ...stale, started_at: '2026-10-12T05:05:00Z' }, now)).toBe(false)
    expect(isStaleAtCap({ ...stale, attempts: 2 }, now)).toBe(false)
  })
})
