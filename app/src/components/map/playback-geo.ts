/**
 * Pure playback geometry, lng-first like the rest of the map pipeline
 * (see routes/route-geo.ts). Works for both renderers (MapLibre and the SVG
 * fallback): they only consume the `PlaybackPosition` returned here.
 *
 * Downsampling seam (AGENTS.md #81): no point reduction happens today. If long
 * activities ever need it, simplify `coords` and `times` together BEFORE calling
 * `cumulativeDistances` / `normalizeTimes`, so every index stays aligned.
 */
import { haversineMeters } from '../routes/route-geo'

export type LngLat = [number, number]

export interface PlaybackPosition {
  lng: number
  lat: number
  /** Index of the last track point at or before this position. */
  index: number
  /** Meters along the track from the first point. */
  distance: number
  /** Degrees clockwise from north of the current segment, or null when undefined. */
  bearing: number | null
}

/** Cumulative haversine distance in meters at each point (first is 0). Compute once per track. */
export function cumulativeDistances(coords: ReadonlyArray<readonly number[]>): number[] {
  const out: number[] = []
  let total = 0
  for (let i = 0; i < coords.length; i++) {
    if (i > 0) total += haversineMeters(coords[i - 1], coords[i])
    out.push(total)
  }
  return out
}

function bearingDeg(a: readonly number[], b: readonly number[]): number | null {
  if (a[0] === b[0] && a[1] === b[1]) return null
  const rad = Math.PI / 180
  const dLng = (b[0] - a[0]) * rad
  const y = Math.sin(dLng) * Math.cos(b[1] * rad)
  const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos(dLng)
  return (Math.atan2(y, x) / rad + 360) % 360
}

/** Position on segment `i` (coords[i] to coords[i+1]) at fraction `f` in 0..1. */
function onSegment(
  coords: ReadonlyArray<readonly number[]>,
  cumulative: ReadonlyArray<number>,
  i: number,
  f: number
): PlaybackPosition {
  const a = coords[i]
  const b = coords[Math.min(i + 1, coords.length - 1)]
  return {
    lng: a[0] + (b[0] - a[0]) * f,
    lat: a[1] + (b[1] - a[1]) * f,
    index: i,
    distance: cumulative[i] + (cumulative[Math.min(i + 1, cumulative.length - 1)] - cumulative[i]) * f,
    bearing: bearingDeg(a, b),
  }
}

/**
 * Position at `progress` (0..1, by distance). Out-of-range progress clamps;
 * NaN counts as 0. Returns null for an empty track. A zero-length track stays
 * at its first point.
 */
export function positionAt(
  coords: ReadonlyArray<readonly number[]>,
  cumulative: ReadonlyArray<number>,
  progress: number
): PlaybackPosition | null {
  const n = coords.length
  if (n === 0) return null
  const total = cumulative[n - 1]
  if (n === 1 || !(total > 0)) {
    return { lng: coords[0][0], lat: coords[0][1], index: 0, distance: 0, bearing: null }
  }
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0
  const target = p * total
  // Last index whose cumulative distance is <= target (binary search).
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (cumulative[mid] <= target) lo = mid
    else hi = mid - 1
  }
  if (lo >= n - 1) return onSegment(coords, cumulative, n - 2, 1)
  const len = cumulative[lo + 1] - cumulative[lo]
  return onSegment(coords, cumulative, lo, len > 0 ? (target - cumulative[lo]) / len : 0)
}

/**
 * Elapsed seconds per point, starting at 0 and never decreasing. GPS streams
 * can contain repeated or out-of-order timestamps; a running maximum keeps the
 * lookup valid (a repeated time means the athlete did not move on the clock).
 */
export function normalizeTimes(rawTimes: ReadonlyArray<number>): number[] {
  const out: number[] = []
  if (!rawTimes.length) return out
  const origin = rawTimes[0]
  let max = 0
  for (const t of rawTimes) {
    const elapsed = t - origin
    if (elapsed > max) max = elapsed
    out.push(max)
  }
  return out
}

/** Total playable seconds of normalized times (0 when empty or all equal). */
export function playbackDuration(times: ReadonlyArray<number>): number {
  return times.length ? times[times.length - 1] : 0
}

/**
 * Position at elapsed time `t` seconds (real time, not distance), interpolating
 * linearly between the two surrounding GPS points. `times` must come from
 * `normalizeTimes` (same length as `coords`). `t` clamps to the track. When
 * several points share a time the later one wins (a jump, no division by zero).
 */
export function positionAtTime(
  coords: ReadonlyArray<readonly number[]>,
  cumulative: ReadonlyArray<number>,
  times: ReadonlyArray<number>,
  t: number
): PlaybackPosition | null {
  const n = Math.min(coords.length, times.length)
  if (n === 0) return null
  if (n === 1) return positionAt(coords, cumulative, 0)
  const clamped = Number.isFinite(t) ? Math.min(times[n - 1], Math.max(times[0], t)) : times[0]
  // Last index whose time is <= clamped.
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid] <= clamped) lo = mid
    else hi = mid - 1
  }
  if (lo >= n - 1) return onSegment(coords, cumulative, n - 2, 1)
  const dt = times[lo + 1] - times[lo]
  return onSegment(coords, cumulative, lo, dt > 0 ? (clamped - times[lo]) / dt : 0)
}

/**
 * Trail so far: all points up to `position.index` plus the interpolated head.
 * Always returns at least two positions (a line needs two), so at the start
 * the trail is a zero-length line at the first point.
 */
export function trailUpTo(coords: ReadonlyArray<readonly number[]>, position: PlaybackPosition): GeoJSON.LineString {
  const out: LngLat[] = coords.slice(0, position.index + 1).map((c) => [c[0], c[1]])
  const last = out[out.length - 1]
  if (!last || last[0] !== position.lng || last[1] !== position.lat) out.push([position.lng, position.lat])
  if (out.length < 2) out.push([...out[0]] as LngLat)
  return { type: 'LineString', coordinates: out }
}

export interface TimedStreamPoint {
  t: number
  v: number
}

/**
 * Value of a numeric stream (heart rate, pace, ...) at time `t`, linearly
 * interpolated and clamped to the stream's ends. Null for an empty stream, a
 * NaN `t`, or a gap of more than `maxGapSeconds` around `t` (so a paused
 * sensor does not show a stale value). Assumes ascending `t`.
 */
export function valueAtTime(
  stream: ReadonlyArray<TimedStreamPoint>,
  t: number,
  maxGapSeconds = 30
): number | null {
  const n = stream.length
  if (n === 0 || !Number.isFinite(t)) return null
  if (t <= stream[0].t) return stream[0].t - t <= maxGapSeconds ? stream[0].v : null
  if (t >= stream[n - 1].t) return t - stream[n - 1].t <= maxGapSeconds ? stream[n - 1].v : null
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (stream[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = stream[lo]
  const b = stream[hi]
  if (b.t - a.t > maxGapSeconds * 2) {
    // Long gap between samples: only trust the nearer sample when it is close.
    const [near, d] = t - a.t <= b.t - t ? [a, t - a.t] : [b, b.t - t]
    return d <= maxGapSeconds ? near.v : null
  }
  return b.t === a.t ? b.v : a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t)
}
