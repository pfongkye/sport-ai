import { describe, it, expect } from 'vitest'
import { HYDRATION, hydrationGuidance } from './hydration'

describe('hydrationGuidance (ACSM/AND/DC 2016)', () => {
  it('has the typical ranges from the stand', () => {
    const h = hydrationGuidance(null)
    expect(h.maxBodyWeightLossPct).toBe(2)
    expect(h.intakeLitresPerHour).toEqual({ min: 0.4, max: 0.8 })
    expect(h.beforeMlPerKg).toEqual({ min: 5, max: 10 })
    expect(h.beforeWindowHours).toEqual({ min: 2, max: 4 })
    expect(h.afterPctOfDeficit).toEqual({ min: 125, max: 150 })
    expect(h.litresPerKgLost).toBe(1)
    expect(h.source).toMatch(/Thomas, Erdman, Burke/)
  })
  it('computes millilitres before exercise from the weight, rounded to 10 ml', () => {
    expect(hydrationGuidance(70).beforeMl).toEqual({ min: 350, max: 700 })
    expect(hydrationGuidance(63.3).beforeMl).toEqual({ min: 320, max: 630 })
    expect(hydrationGuidance(70).weightKg).toBe(70)
  })
  it('has no millilitres and no weight when the weight is unknown or unusable', () => {
    for (const w of [null, undefined, 0, -3, NaN, 400]) {
      const h = hydrationGuidance(w)
      expect(h.beforeMl).toBeNull()
      expect(h.weightKg).toBeNull()
    }
  })
  it('exports no sweat-rate or drink-more figure: the app never advises drinking above sweat rate', () => {
    expect(Object.keys(HYDRATION)).not.toContain('sweatRate')
    expect(HYDRATION.intakeLitresPerHour.max).toBeLessThanOrEqual(0.8)
  })
})
