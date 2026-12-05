import { describe, expect, it } from 'vitest'
import { haversineMeters } from '../routes/route-geo'
import {
  cumulativeDistances,
  normalizeTimes,
  playbackDuration,
  positionAt,
  positionAtTime,
  trailUpTo,
  valueAtTime,
} from './playback-geo'
import { toTimedLngLatLine } from './activity-geo'

// Two 1-degree-of-longitude legs on the equator, so distances are easy to reason about.
const line: [number, number][] = [
  [0, 0],
  [1, 0],
  [2, 0],
]
const cum = cumulativeDistances(line)

describe('cumulativeDistances', () => {
  it('starts at 0 and accumulates haversine legs', () => {
    const leg = haversineMeters(line[0], line[1])
    expect(cum[0]).toBe(0)
    expect(cum[1]).toBeCloseTo(leg, 3)
    expect(cum[2]).toBeCloseTo(2 * leg, 3)
    expect(leg).toBeGreaterThan(111_000)
  })
  it('handles empty and single point', () => {
    expect(cumulativeDistances([])).toEqual([])
    expect(cumulativeDistances([[3, 4]])).toEqual([0])
  })
})

describe('positionAt', () => {
  it('interpolates by distance', () => {
    const p = positionAt(line, cum, 0.25)!
    expect(p.lng).toBeCloseTo(0.5, 6)
    expect(p.index).toBe(0)
    expect(p.distance).toBeCloseTo(cum[2] / 4, 3)
    expect(p.bearing).toBeCloseTo(90, 3)
  })
  it('clamps progress outside 0..1 and treats NaN as 0', () => {
    expect(positionAt(line, cum, -3)!.lng).toBe(0)
    expect(positionAt(line, cum, 7)!.lng).toBe(2)
    expect(positionAt(line, cum, 7)!.distance).toBeCloseTo(cum[2], 3)
    expect(positionAt(line, cum, NaN)!.lng).toBe(0)
  })
  it('returns null for an empty track and the point for one point', () => {
    expect(positionAt([], [], 0.5)).toBeNull()
    expect(positionAt([[5, 6]], [0], 0.9)).toMatchObject({ lng: 5, lat: 6, index: 0, distance: 0, bearing: null })
  })
  it('stays put on a zero-length track (duplicate points)', () => {
    const dup: [number, number][] = [[1, 1], [1, 1], [1, 1]]
    expect(positionAt(dup, cumulativeDistances(dup), 0.5)).toMatchObject({ lng: 1, lat: 1, distance: 0 })
  })
  it('passes through duplicate points without NaN', () => {
    const c: [number, number][] = [[0, 0], [1, 0], [1, 0], [2, 0]]
    const p = positionAt(c, cumulativeDistances(c), 0.75)!
    expect(Number.isFinite(p.lng)).toBe(true)
    expect(p.lng).toBeCloseTo(1.5, 6)
  })
})

describe('normalizeTimes', () => {
  it('is relative to the first sample', () => {
    expect(normalizeTimes([100, 110, 130])).toEqual([0, 10, 30])
  })
  it('never decreases (running max) for out-of-order samples', () => {
    expect(normalizeTimes([0, 10, 5, 20])).toEqual([0, 10, 10, 20])
  })
  it('handles empty input and reports duration', () => {
    expect(normalizeTimes([])).toEqual([])
    expect(playbackDuration([])).toBe(0)
    expect(playbackDuration(normalizeTimes([5, 5, 5]))).toBe(0)
    expect(playbackDuration(normalizeTimes([5, 9]))).toBe(4)
  })
})

describe('positionAtTime', () => {
  // The second leg takes 9x longer: real time, not distance, drives the marker.
  const times = [0, 10, 100]
  it('interpolates by elapsed time, not by distance', () => {
    expect(positionAtTime(line, cum, times, 5)!.lng).toBeCloseTo(0.5, 6)
    expect(positionAtTime(line, cum, times, 10)!.lng).toBeCloseTo(1, 6)
    expect(positionAtTime(line, cum, times, 55)!.lng).toBeCloseTo(1.5, 6)
    expect(positionAtTime(line, cum, times, 55)!.index).toBe(1)
  })
  it('clamps before the start and after the end', () => {
    expect(positionAtTime(line, cum, times, -5)!.lng).toBe(0)
    const end = positionAtTime(line, cum, times, 1e6)!
    expect(end.lng).toBe(2)
    expect(end.distance).toBeCloseTo(cum[2], 3)
    expect(positionAtTime(line, cum, times, NaN)!.lng).toBe(0)
  })
  it('handles equal times without dividing by zero (later point wins)', () => {
    const c: [number, number][] = [[0, 0], [1, 0], [2, 0]]
    const p = positionAtTime(c, cumulativeDistances(c), [0, 10, 10], 10)!
    expect(Number.isFinite(p.lng)).toBe(true)
    expect(p.lng).toBe(2)
    expect(positionAtTime(c, cumulativeDistances(c), [0, 0, 10], 0)!.lng).toBe(1)
  })
  it('works with out-of-order raw times via normalizeTimes', () => {
    const t = normalizeTimes([0, 10, 4])
    expect(positionAtTime(line, cum, t, 10)!.lng).toBe(2)
  })
  it('empty and single point', () => {
    expect(positionAtTime([], [], [], 3)).toBeNull()
    expect(positionAtTime([[1, 2]], [0], [0], 3)).toMatchObject({ lng: 1, lat: 2 })
  })
})

describe('trailUpTo', () => {
  it('returns passed points plus the interpolated head', () => {
    const head = positionAt(line, cum, 0.75)!
    const trail = trailUpTo(line, head)
    expect(trail.type).toBe('LineString')
    expect(trail.coordinates).toHaveLength(3)
    expect(trail.coordinates[1]).toEqual([1, 0])
    expect(trail.coordinates[2][0]).toBeCloseTo(1.5, 6)
  })
  it('does not duplicate the head when it sits on a point', () => {
    const trail = trailUpTo(line, positionAt(line, cum, 1)!)
    expect(trail.coordinates).toEqual(line)
  })
  it('is a valid two-position line at the start', () => {
    const trail = trailUpTo(line, positionAt(line, cum, 0)!)
    expect(trail.coordinates).toEqual([[0, 0], [0, 0]])
  })
})

describe('valueAtTime', () => {
  const hr = [{ t: 0, v: 100 }, { t: 10, v: 150 }, { t: 20, v: 130 }]
  it('interpolates linearly', () => {
    expect(valueAtTime(hr, 5)).toBeCloseTo(125, 6)
    expect(valueAtTime(hr, 15)).toBeCloseTo(140, 6)
    expect(valueAtTime(hr, 10)).toBe(150)
  })
  it('clamps near the ends and returns null far outside', () => {
    expect(valueAtTime(hr, -5)).toBe(100)
    expect(valueAtTime(hr, 25)).toBe(130)
    expect(valueAtTime(hr, 500)).toBeNull()
  })
  it('returns null for an empty stream or NaN time', () => {
    expect(valueAtTime([], 1)).toBeNull()
    expect(valueAtTime(hr, NaN)).toBeNull()
  })
  it('does not bridge a long sensor gap', () => {
    const gap = [{ t: 0, v: 100 }, { t: 300, v: 160 }]
    expect(valueAtTime(gap, 150)).toBeNull()
    expect(valueAtTime(gap, 10)).toBe(100)
  })
  it('tolerates duplicate timestamps', () => {
    expect(Number.isFinite(valueAtTime([{ t: 0, v: 1 }, { t: 5, v: 2 }, { t: 5, v: 3 }, { t: 9, v: 4 }], 5)!)).toBe(true)
  })
})

describe('toTimedLngLatLine', () => {
  it('keeps line and times aligned when invalid points are dropped', () => {
    const { line: l, times } = toTimedLngLatLine([
      { t: 0, v: [10, 20] },
      { t: 1, v: [999, 20] },
      { t: NaN, v: [11, 21] },
      { t: 3, v: [12, 22] },
    ])
    expect(l).toEqual([[20, 10], [22, 12]])
    expect(times).toEqual([0, 3])
  })
})
