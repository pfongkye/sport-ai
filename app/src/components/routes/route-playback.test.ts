import { describe, expect, it } from 'vitest'
import {
  ROUTE_PLAYBACK_SECONDS,
  buildRouteTrack,
  isRoutePlayable,
  routePositionAt,
  routeProgress,
  routeTrailAt,
} from './route-playback'

// Two legs along the equator: ~1 degree = 111 km, second leg twice as long.
const coords = [
  [0, 0, 10],
  [0.01, 0, 12],
  [0.03, 0, 15],
]

describe('route playback', () => {
  it('builds a lng/lat track with cumulative distances once', () => {
    const track = buildRouteTrack(coords)
    expect(track.line[0]).toEqual([0, 0])
    expect(track.cumulative[0]).toBe(0)
    expect(track.total).toBe(track.cumulative[2])
    expect(track.cumulative[2] / track.cumulative[1]).toBeCloseTo(3, 3)
    expect(isRoutePlayable(track)).toBe(true)
  })

  it('is not playable for fewer than two points or zero length', () => {
    expect(isRoutePlayable(buildRouteTrack([]))).toBe(false)
    expect(isRoutePlayable(buildRouteTrack([[1, 1]]))).toBe(false)
    expect(isRoutePlayable(buildRouteTrack([[1, 1], [1, 1]]))).toBe(false)
  })

  it('maps time to progress linearly and clamps', () => {
    expect(routeProgress(0)).toBe(0)
    expect(routeProgress(ROUTE_PLAYBACK_SECONDS / 2)).toBe(0.5)
    expect(routeProgress(999)).toBe(1)
    expect(routeProgress(-5)).toBe(0)
    expect(routeProgress(NaN)).toBe(0)
    expect(routeProgress(5, 0)).toBe(0)
  })

  it('moves at constant speed by distance, not by point index', () => {
    const track = buildRouteTrack(coords)
    const quarter = routePositionAt(track, ROUTE_PLAYBACK_SECONDS / 4)!
    const half = routePositionAt(track, ROUTE_PLAYBACK_SECONDS / 2)!
    expect(quarter.distance).toBeCloseTo(track.total / 4, 3)
    expect(half.distance).toBeCloseTo(track.total / 2, 3)
    // Index 0..1 holds only a third of the length: the dot passes the middle point before halfway.
    expect(half.index).toBe(1)
    expect(routePositionAt(track, ROUTE_PLAYBACK_SECONDS)!.lng).toBeCloseTo(0.03, 6)
  })

  it('builds a progressive trail ending at the dot', () => {
    const track = buildRouteTrack(coords)
    const trail = routeTrailAt(track, ROUTE_PLAYBACK_SECONDS / 2)!
    const head = routePositionAt(track, ROUTE_PLAYBACK_SECONDS / 2)!
    expect(trail[0]).toEqual([0, 0])
    expect(trail[trail.length - 1]).toEqual([head.lng, head.lat])
    expect(routeTrailAt(buildRouteTrack([]), 3)).toBeNull()
  })
})
