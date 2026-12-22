import { describe, it, expect } from 'vitest'
import { analyseHabits, timeOfDayOf, type PatternActivity } from './patterns'
import { addDays } from '@/lib/plan/dates'

// 2026-05-13 is a Wednesday. Complete weeks before it start on Mondays.
const today = '2026-05-13'
const act = (date: string, time: string, over: Partial<PatternActivity> = {}): PatternActivity => ({
  started_at: `${date}T${time}:00Z`,
  sport_type: 'run',
  distance_m: 8000,
  duration_s: 2700,
  avg_hr_bpm: 150,
  rpe: 5,
  training_load: 50,
  ...over,
})

/** 12 complete weeks: Tue 8 km morning, Thu 6 km morning, Sat 16 km morning (long run). */
function regular(): PatternActivity[] {
  const out: PatternActivity[] = []
  const firstMonday = '2026-02-16'
  for (let w = 0; w < 12; w++) {
    const mon = addDays(firstMonday, w * 7)
    out.push(act(addDays(mon, 1), '07:00', { distance_m: 8000 }))
    out.push(act(addDays(mon, 3), '07:30', { distance_m: 6000, duration_s: 2000 }))
    out.push(act(addDays(mon, 5), '08:00', { distance_m: 16000, duration_s: 5400 }))
  }
  return out
}

describe('timeOfDayOf', () => {
  it('buckets hours', () => {
    expect(timeOfDayOf(6)).toBe('morning')
    expect(timeOfDayOf(12)).toBe('midday')
    expect(timeOfDayOf(18)).toBe('evening')
    expect(timeOfDayOf(23)).toBe('night')
    expect(timeOfDayOf(3)).toBe('night')
  })
})

describe('analyseHabits', () => {
  it('extracts a regular pattern', () => {
    const p = analyseHabits(regular(), { tz: 'UTC', today })
    expect(p.reliable).toBe(true)
    expect(p.reason).toBeNull()
    expect(p.sessionCount).toBe(36)
    expect(p.weekdayHistogram).toEqual([0, 12, 0, 12, 0, 12, 0])
    expect(p.timeOfDayHistogram.morning).toBe(36)
    expect(p.preferredLongRunDay).toBe(5)
    expect(p.restDays).toEqual([0, 2, 4, 6])
    expect(p.consistency.sessionsPerWeek).toBe(3)
    expect(p.consistency.activeWeeksRatio).toBe(1)
    expect(p.weeklyVolume.meanDistanceM).toBe(30000)
    expect(p.weeklyVolume.trend).toBe('flat')
    const sat = p.typicalSessions.find((t) => t.sport === 'run' && t.weekday === 5)
    expect(sat).toMatchObject({ count: 12, medianDistanceM: 16000, medianDurationS: 5400 })
    expect(p.typicalSessions.find((t) => t.weekday === null)?.count).toBe(36)
  })

  it('uses the athlete time zone for weekday and time of day', () => {
    // 23:30 UTC Tuesday is 08:30 Wednesday in Tokyo.
    const p = analyseHabits([act('2026-05-12', '23:30')], { tz: 'Asia/Tokyo', today })
    expect(p.weekdayHistogram[2]).toBe(1)
    expect(p.timeOfDayHistogram.morning).toBe(1)
  })

  it('detects an upward volume trend', () => {
    const acts: PatternActivity[] = []
    for (let w = 0; w < 12; w++) {
      const mon = addDays('2026-02-16', w * 7)
      for (let i = 0; i < 3; i++)
        acts.push(act(addDays(mon, i * 2), '07:00', { distance_m: 4000 + w * 1000 }))
    }
    expect(analyseHabits(acts, { tz: 'UTC', today }).weeklyVolume.trend).toBe('up')
  })

  it('is not reliable with sparse data and invents no habits', () => {
    const p = analyseHabits([act('2026-05-05', '07:00'), act('2026-05-09', '07:00')], {
      tz: 'UTC',
      today,
    })
    expect(p.reliable).toBe(false)
    expect(p.reason).toMatch(/2 sessions/)
    expect(p.preferredLongRunDay).toBeNull()
    expect(p.restDays).toEqual([])
    expect(p.weeklyVolume.trend).toBeNull()
  })

  it('handles no activities', () => {
    const p = analyseHabits([], { tz: 'UTC', today })
    expect(p.reliable).toBe(false)
    expect(p.sessionCount).toBe(0)
    expect(p.typicalSessions).toEqual([])
    expect(p.consistency).toEqual({ sessionsPerWeek: 0, activeWeeksRatio: 0 })
  })

  it('many sessions in too few weeks is not reliable', () => {
    const acts = Array.from({ length: 14 }, (_, i) => act(addDays('2026-05-04', i % 7), '07:00'))
    const p = analyseHabits(acts, { tz: 'UTC', today })
    expect(p.reliable).toBe(false)
    expect(p.reason).toMatch(/weeks/)
  })

  it('ignores activities outside the window and with bad dates', () => {
    const acts = [act('2025-01-01', '07:00'), { ...act('2026-05-05', '07:00'), started_at: 'nope' }]
    expect(analyseHabits(acts, { tz: 'UTC', today }).sessionCount).toBe(0)
  })
})
