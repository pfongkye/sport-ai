/**
 * Route proposal playback: a constant-speed animation of the course by
 * distance. A proposal has no time data, so the nominal 30 s (at 1x) maps
 * linearly onto the line's length. It is an animation, not a pace prediction.
 * Reuses positionAt / trailUpTo from map/playback-geo (lng-first).
 */
import {
  cumulativeDistances,
  positionAt,
  trailUpTo,
  type LngLat,
  type PlaybackPosition,
} from '../map/playback-geo'

/** Seconds the whole course takes at 1x. */
export const ROUTE_PLAYBACK_SECONDS = 30
export const ROUTE_PLAYBACK_SPEEDS = [1, 2, 4] as const

export interface RouteTrack {
  /** [lng, lat] only (elevation dropped). */
  line: LngLat[]
  /** Cumulative meters per point; computed once per geometry. */
  cumulative: number[]
  /** Course length in meters. */
  total: number
}

export function buildRouteTrack(coordinates: ReadonlyArray<readonly number[]>): RouteTrack {
  const line = coordinates.map((c): LngLat => [c[0], c[1]])
  const cumulative = cumulativeDistances(line)
  return { line, cumulative, total: cumulative[cumulative.length - 1] ?? 0 }
}

/** A route can be animated when it has at least two points and a non-zero length. */
export function isRoutePlayable(track: RouteTrack): boolean {
  return track.line.length > 1 && track.total > 0
}

/** Progress 0..1 for `time` seconds of a `duration`-second animation. Clamped; NaN counts as 0. */
export function routeProgress(time: number, duration = ROUTE_PLAYBACK_SECONDS): number {
  if (!Number.isFinite(time) || !(duration > 0)) return 0
  return Math.min(1, Math.max(0, time / duration))
}

export function routePositionAt(track: RouteTrack, time: number, duration = ROUTE_PLAYBACK_SECONDS): PlaybackPosition | null {
  return positionAt(track.line, track.cumulative, routeProgress(time, duration))
}

/** Trail from the start up to `time`, or null for an empty track. */
export function routeTrailAt(track: RouteTrack, time: number, duration = ROUTE_PLAYBACK_SECONDS): LngLat[] | null {
  const head = routePositionAt(track, time, duration)
  return head ? (trailUpTo(track.line, head).coordinates as LngLat[]) : null
}
