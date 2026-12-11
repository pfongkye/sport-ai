import { describe, it, expect } from 'vitest'
import { normalizeStartedAt, formatLocalDateTime } from './started-at'
import { activityDraftSchema } from './draft-schema'

describe('normalizeStartedAt', () => {
  it('reproduces the bug: the strict draft schema rejects local date-times', () => {
    for (const v of ['2026-12-07T12:00', '2026-12-07 12:00', '2026-12-07T12:00:00']) {
      expect(activityDraftSchema.shape.startedAt.safeParse(v).success).toBe(false)
    }
  })

  it('reads local wall-clock time in the athlete zone (Paris, winter = UTC+1)', () => {
    expect(normalizeStartedAt('2026-12-07T12:00', 'Europe/Paris')).toBe('2026-12-07T11:00:00.000Z')
    expect(normalizeStartedAt('2026-12-07 12:00', 'Europe/Paris')).toBe('2026-12-07T11:00:00.000Z')
    expect(normalizeStartedAt('2026-12-07T12:00:00', 'Europe/Paris')).toBe('2026-12-07T11:00:00.000Z')
  })

  it('handles summer time and other zones', () => {
    expect(normalizeStartedAt('2026-07-07T12:00', 'Europe/Paris')).toBe('2026-07-07T10:00:00.000Z')
    expect(normalizeStartedAt('2026-12-07T12:00', 'America/New_York')).toBe('2026-12-07T17:00:00.000Z')
    expect(normalizeStartedAt('2026-12-07T12:00', null)).toBe('2026-12-07T12:00:00.000Z')
    expect(normalizeStartedAt('2026-12-07T12:00', 'Not/AZone')).toBe('2026-12-07T12:00:00.000Z')
  })

  it('keeps explicit offsets and Z', () => {
    expect(normalizeStartedAt('2026-12-07T12:00:00Z', 'Europe/Paris')).toBe('2026-12-07T12:00:00.000Z')
    expect(normalizeStartedAt('2026-12-07T12:00:00+01:00', 'Asia/Tokyo')).toBe('2026-12-07T11:00:00.000Z')
    expect(normalizeStartedAt('2026-12-07T12:00+0100', 'Asia/Tokyo')).toBe('2026-12-07T11:00:00.000Z')
  })

  it('rejects date-only, garbage and impossible dates', () => {
    expect(normalizeStartedAt('2026-12-07', 'Europe/Paris')).toBeNull()
    expect(normalizeStartedAt('today at noon', 'Europe/Paris')).toBeNull()
    expect(normalizeStartedAt('2026-02-31T12:00', 'Europe/Paris')).toBeNull()
    expect(normalizeStartedAt('2026-12-07T25:00', 'Europe/Paris')).toBeNull()
  })

  it('formats an instant back to local time', () => {
    expect(formatLocalDateTime('2026-12-07T11:00:00.000Z', 'Europe/Paris')).toBe('2026-12-07 12:00')
  })
})
