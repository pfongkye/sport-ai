import { describe, it, expect } from 'vitest'
import { applyPaceLimit, hiddenShare, paceFilterBounds } from './pace-filter'

// A 5:00 /km run with a few stops (huge paces), like the screenshot of the bug report.
const run = [...Array.from({ length: 95 }, (_, i) => 290 + (i % 20)), 3000, 6000, 10000, 10000, 2500]

describe('paceFilterBounds', () => {
  it('goes from the fast end of the run to its slowest pace, capped at 30:00 /km', () => {
    const b = paceFilterBounds(run)!
    expect(b.min).toBe(290)
    expect(b.max).toBe(1800)
    expect(b.min % 5).toBe(0)
  })
  it('rounds the slowest pace up to a step when under the cap', () => {
    expect(paceFilterBounds([300, 301, 302, 333])).toEqual({ min: 300, max: 335 })
  })
  it('never goes under 2:00 /km', () => {
    expect(paceFilterBounds([30, 40, 400])!.min).toBe(120)
  })
  it('null without spread or data', () => {
    expect(paceFilterBounds([])).toBeNull()
    expect(paceFilterBounds([300])).toBeNull()
    expect(paceFilterBounds([300, 302])).toBeNull()
    expect(paceFilterBounds([NaN, 0, -5])).toBeNull()
  })
})

describe('applyPaceLimit', () => {
  const data = [{ t: 0, v: 290 }, { t: 1, v: 300 }, { t: 2, v: 301 }, { t: 3, v: 10000 }]
  it('turns slower points into gaps and keeps the limit itself (inclusive)', () => {
    expect(applyPaceLimit(data, 300)).toEqual([{ t: 0, v: 290 }, { t: 1, v: 300 }, { t: 2, v: null }, { t: 3, v: null }])
  })
  it('keeps everything without a limit', () => {
    expect(applyPaceLimit(data, null)).toBe(data)
  })
})

describe('hiddenShare', () => {
  it('counts the hidden points as a whole percent', () => {
    expect(hiddenShare(run, 300)).toBe(Math.round((run.filter((v) => v > 300).length / run.length) * 100))
    expect(hiddenShare(run, 1800)).toBe(5)
    expect(hiddenShare(run, null)).toBe(0)
    expect(hiddenShare([], 300)).toBe(0)
  })
})
