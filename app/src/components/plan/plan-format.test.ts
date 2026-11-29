import { describe, it, expect, afterEach, vi } from 'vitest'
import { completionColor, completionPercent, dayLabel, prefillGoalDate, weekLabel } from './plan-format'

describe('plan date labels never shift with the viewer zone', () => {
  const original = process.env.TZ
  afterEach(() => {
    process.env.TZ = original
    vi.resetModules()
  })
  it('formats a plain date as the same day for a negative-offset runtime zone', () => {
    process.env.TZ = 'Pacific/Honolulu'
    expect(dayLabel('2026-10-12')).toBe('Mon 12 Oct')
    expect(weekLabel('2026-10-12', '2026-10-18')).toBe('12 Oct – 18 Oct')
  })
  it('formats the same for a positive-offset runtime zone', () => {
    process.env.TZ = 'Pacific/Auckland'
    expect(dayLabel('2026-10-12')).toBe('Mon 12 Oct')
  })
})

describe('prefillGoalDate', () => {
  it('keeps a race date at least 7 days away', () => {
    expect(prefillGoalDate('2026-12-06', '2026-11-29')).toBe('2026-12-06')
  })
  it('clears a race date that is past or within 7 days (submit would be GOAL_TOO_SOON)', () => {
    expect(prefillGoalDate('2026-12-06', '2026-12-07')).toBe('')
    expect(prefillGoalDate('2026-12-06', '2026-11-30')).toBe('')
  })
})

describe('completionPercent', () => {
  const t = { target_distance_m: 10000, target_duration_s: 3600 }
  it('computes distance based percentages', () => {
    expect(completionPercent({ ...t, completed_distance_m: 7000 })).toBe(70)
    expect(completionPercent({ ...t, completed_distance_m: 10000 })).toBe(100)
    expect(completionPercent({ ...t, completed_distance_m: 11000 })).toBe(110)
  })
  it('falls back to duration', () => {
    expect(completionPercent({ target_distance_m: null, target_duration_s: 3600, completed_duration_s: 1800 })).toBe(50)
    expect(completionPercent({ ...t, completed_distance_m: null, completed_duration_s: 4320 })).toBe(120)
  })
  it('is null when not computable', () => {
    expect(completionPercent({ ...t })).toBeNull()
    expect(completionPercent({ target_distance_m: null, target_duration_s: null, completed_distance_m: 5000 })).toBeNull()
    expect(completionPercent({ ...t, completed_distance_m: 0, completed_duration_s: 0 })).toBeNull()
  })
})

describe('completionColor', () => {
  it('buckets by percentage', () => {
    expect(completionColor(30)).toBe('#f59e0b')
    expect(completionColor(70)).toBe('#3b82f6')
    expect(completionColor(90)).toBe('#22c55e')
    expect(completionColor(110)).toBe('#22c55e')
    expect(completionColor(111)).toBe('#a855f7')
  })
})
