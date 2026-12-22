import { describe, it, expect } from 'vitest'
import { computeFormScore } from './form'
import type { ReadinessResult } from '@/types/activity'

const readiness = (score: number): ReadinessResult => ({
  score,
  label: score >= 75 ? 'Fresh' : score >= 55 ? 'Optimal' : score >= 35 ? 'Tired' : 'Very Fatigued',
  message: 'm',
  atl: 1,
  ctl: 1,
  tsb: 0,
})
const ci = (
  over: Partial<{
    date: string
    mood: number
    energy: number
    soreness: number
    sleep_h: number | null
  }> = {}
) => ({
  date: '2026-05-10',
  mood: 3,
  energy: 3,
  soreness: 3,
  sleep_h: null,
  ...over,
})
const today = '2026-05-10'

describe('computeFormScore', () => {
  it('equals readiness without check-ins', () => {
    const f = computeFormScore(readiness(70), [], today)
    expect(f.score).toBe(70)
    expect(f.label).toBe('Optimal')
    expect(f.reasons).toHaveLength(1)
  })

  it('neutral or happy check-ins never raise the score', () => {
    const f = computeFormScore(
      readiness(40),
      [ci({ mood: 5, energy: 5, soreness: 1, sleep_h: 9 })],
      today
    )
    expect(f.score).toBe(40)
    expect(f.label).toBe('Tired')
  })

  it('low mood, low energy and high soreness lower it with reasons', () => {
    const f = computeFormScore(
      readiness(80),
      [ci({ mood: 1, energy: 2, soreness: 5, sleep_h: 5 })],
      today
    )
    expect(f.score).toBe(80 - 15 - 15 - 25 - 5)
    expect(f.label).toBe('Very Fatigued')
    expect(f.reasons.join(' ')).toMatch(/mood/i)
    expect(f.reasons.join(' ')).toMatch(/energy/i)
    expect(f.reasons.join(' ')).toMatch(/soreness/i)
    expect(f.reasons.join(' ')).toMatch(/sleep/i)
  })

  it('clamps at 0', () => {
    expect(
      computeFormScore(readiness(20), [ci({ mood: 1, energy: 1, soreness: 5 })], today).score
    ).toBe(0)
  })

  it('ignores stale and future check-ins, uses the latest recent one', () => {
    expect(
      computeFormScore(readiness(80), [ci({ date: '2026-05-07', soreness: 5 })], today).score
    ).toBe(80)
    expect(
      computeFormScore(readiness(80), [ci({ date: '2026-05-11', soreness: 5 })], today).score
    ).toBe(80)
    const f = computeFormScore(
      readiness(80),
      [ci({ date: '2026-05-09', soreness: 5 }), ci({ date: '2026-05-10', soreness: 1 })],
      today
    )
    expect(f.score).toBe(80)
  })

  it('handles missing readiness (no history)', () => {
    expect(computeFormScore(null, [], today).score).toBe(80)
    expect(computeFormScore(null, [ci({ energy: 1 })], today).score).toBe(60)
  })
})
