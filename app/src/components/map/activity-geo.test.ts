import { describe, expect, it } from 'vitest'
import { lineBounds, toLngLatLine } from './activity-geo'

describe('toLngLatLine', () => {
  it('swaps lat-first points to lng-first', () => {
    expect(toLngLatLine([[48.85, 2.35], [48.86, 2.36]])).toEqual([[2.35, 48.85], [2.36, 48.86]])
  })
  it('drops non-finite and out-of-range points', () => {
    expect(toLngLatLine([[NaN, 1], [91, 0], [0, 181], [10, 20]])).toEqual([[20, 10]])
  })
  it('handles empty input', () => {
    expect(toLngLatLine([])).toEqual([])
  })
})

describe('lineBounds', () => {
  it('returns null for an empty line', () => {
    expect(lineBounds([])).toBeNull()
  })
  it('computes [minLng, minLat, maxLng, maxLat]', () => {
    expect(lineBounds([[2, 48], [3, 47], [1, 49]])).toEqual([1, 47, 3, 49])
  })
  it('handles a single point', () => {
    expect(lineBounds([[2, 48]])).toEqual([2, 48, 2, 48])
  })
})
