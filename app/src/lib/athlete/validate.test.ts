import { describe, it, expect } from 'vitest'
import {
  checkBounds,
  decideMetricWrite,
  deviation,
  isDeviating,
  METRIC_BOUNDS,
  METRICS,
  type MetricName,
} from './validate'

describe('checkBounds', () => {
  const table: [MetricName, number, number][] = [
    ['max_hr', 120, 230],
    ['resting_hr', 25, 120],
    ['weight_kg', 25, 250],
    ['height_cm', 100, 250],
    ['body_fat_pct', 3, 60],
  ]
  it('has bounds for every metric', () => {
    expect(Object.keys(METRIC_BOUNDS).sort()).toEqual([...METRICS].sort())
  })
  it.each(table)('%s accepts %d and %d, rejects just outside', (metric, min, max) => {
    expect(checkBounds(metric, min).status).toBe('ok')
    expect(checkBounds(metric, max).status).toBe('ok')
    expect(checkBounds(metric, min - 0.1)).toEqual({
      status: 'out_of_bounds',
      metric,
      value: min - 0.1,
      min,
      max,
    })
    expect(checkBounds(metric, max + 0.1).status).toBe('out_of_bounds')
  })
  it('rejects NaN and Infinity', () => {
    expect(checkBounds('weight_kg', NaN).status).toBe('out_of_bounds')
    expect(checkBounds('weight_kg', Infinity).status).toBe('out_of_bounds')
  })
})

describe('deviation', () => {
  it('is |next − reference| / reference', () => {
    expect(deviation(100, 110)).toBeCloseTo(0.1, 12)
    expect(deviation(100, 90)).toBeCloseTo(0.1, 12)
  })
  it('is null without a usable reference', () => {
    expect(deviation(0, 50)).toBeNull()
    expect(deviation(null, 50)).toBeNull()
    expect(deviation(undefined, 50)).toBeNull()
    expect(deviation(NaN, 50)).toBeNull()
    expect(deviation(-5, 50)).toBeNull()
  })
})

describe('isDeviating', () => {
  it('warns at exactly 10% upward', () => {
    expect(isDeviating(100, 110)).toBe(true)
    expect(isDeviating(50, 55)).toBe(true)
    expect(isDeviating(59.9, 65.89)).toBe(true)
  })
  it('warns at exactly 10% downward', () => {
    expect(isDeviating(100, 90)).toBe(true)
    expect(isDeviating(80, 72)).toBe(true)
  })
  it('does not warn just under 10%', () => {
    expect(isDeviating(100, 109.9)).toBe(false)
    expect(isDeviating(100, 90.1)).toBe(false)
    expect(isDeviating(100, 100)).toBe(false)
  })
  it('warns above 10% in both directions', () => {
    expect(isDeviating(100, 125)).toBe(true)
    expect(isDeviating(100, 70)).toBe(true)
  })
  it('does not warn and does not divide by zero without a reference', () => {
    expect(isDeviating(0, 70)).toBe(false)
    expect(isDeviating(null, 70)).toBe(false)
    expect(isDeviating(undefined, 70)).toBe(false)
  })
})

describe('decideMetricWrite', () => {
  it('rejects out-of-bounds values, even when confirmed', () => {
    const r = decideMetricWrite({
      metric: 'max_hr',
      reference: 180,
      next: 250,
      confirmedDeviation: true,
    })
    expect(r).toEqual({
      decision: 'reject',
      reason: 'out_of_bounds',
      bounds: { min: 120, max: 230 },
    })
  })
  it('asks for confirmation on a deviating write without confirmedDeviation', () => {
    const r = decideMetricWrite({ metric: 'weight_kg', reference: 70, next: 77 })
    expect(r.decision).toBe('needs_confirmation')
    expect(
      decideMetricWrite({ metric: 'weight_kg', reference: 70, next: 77, confirmedDeviation: false })
        .decision
    ).toBe('needs_confirmation')
  })
  it('reports the deviation with the confirmation request', () => {
    const r = decideMetricWrite({ metric: 'weight_kg', reference: 100, next: 80 })
    expect(r.decision === 'needs_confirmation' && r.deviation).toBeCloseTo(0.2, 12)
  })
  it('accepts a deviating write with confirmedDeviation true', () => {
    expect(
      decideMetricWrite({ metric: 'weight_kg', reference: 70, next: 77, confirmedDeviation: true })
    ).toEqual({
      decision: 'accept',
    })
  })
  it('accepts a small change and a first value', () => {
    expect(decideMetricWrite({ metric: 'resting_hr', reference: 50, next: 52 }).decision).toBe(
      'accept'
    )
    expect(decideMetricWrite({ metric: 'resting_hr', reference: null, next: 52 }).decision).toBe(
      'accept'
    )
    expect(decideMetricWrite({ metric: 'resting_hr', reference: 0, next: 52 }).decision).toBe(
      'accept'
    )
  })
})
