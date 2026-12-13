import { haversineM } from '@/lib/importers/helpers'

/** A raw stream point as stored in `activity_streams.data`. */
export interface StreamPoint {
  t: number
  v: number | [number, number]
}

export type RawStreams = Partial<Record<'latlng' | 'pace' | 'heartrate' | 'altitude' | 'cadence', StreamPoint[]>>

/** One scalar sample (heart rate, altitude, cadence) at time t. */
export interface Scalar {
  t: number
  v: number
}

/** Cumulative distance d (metres) at time t (seconds from the start). Strictly increasing t, non-decreasing d. */
export interface DistPoint {
  t: number
  d: number
}

/** A GPS position with its time and cumulative distance, in recorded order. */
export interface TrackPoint {
  t: number
  d: number
  lat: number
  lng: number
}

export interface RunSeries {
  dist: DistPoint[]
  /** GPS positions aligned with `dist`; only when the distance comes from GPS. */
  track?: TrackPoint[]
  hr: Scalar[]
  altitude: Scalar[]
  cadence: Scalar[]
  /** Where the distance comes from: GPS positions, or the pace stream integrated over time. */
  distanceSource: 'gps' | 'pace'
  totalM: number
  durationS: number
}

function scalars(points: StreamPoint[] | undefined): Scalar[] {
  if (!points) return []
  const out: Scalar[] = []
  for (const p of points) {
    if (typeof p.v === 'number' && Number.isFinite(p.v) && Number.isFinite(p.t)) out.push({ t: p.t, v: p.v })
  }
  out.sort((a, b) => a.t - b.t)
  // keep the last value when a timestamp repeats
  const dedup: Scalar[] = []
  for (const s of out) {
    if (dedup.length && dedup[dedup.length - 1].t === s.t) dedup[dedup.length - 1] = s
    else dedup.push(s)
  }
  return dedup
}

/**
 * Build the cumulative distance series. GPS is preferred (ground truth for distance);
 * the pace stream (s/km) integrated over time is the fallback (treadmill, no GPS).
 * Returns null when neither stream has at least two points.
 */
export function buildRunSeries(streams: RawStreams): RunSeries | null {
  let dist: DistPoint[] = []
  const track: TrackPoint[] = []
  let distanceSource: 'gps' | 'pace' = 'gps'

  const latlng = (streams.latlng ?? [])
    .filter((p) => Array.isArray(p.v) && p.v.length === 2 && Number.isFinite(p.t))
    .sort((a, b) => a.t - b.t)
  if (latlng.length > 1) {
    let cum = 0
    let prev: [number, number] | null = null
    for (const p of latlng) {
      const v = p.v as [number, number]
      if (prev) cum += haversineM(prev, v)
      prev = v
      if (dist.length && dist[dist.length - 1].t === p.t) {
        dist[dist.length - 1].d = cum
        track[track.length - 1] = { t: p.t, d: cum, lat: v[0], lng: v[1] }
      } else {
        dist.push({ t: p.t, d: cum })
        track.push({ t: p.t, d: cum, lat: v[0], lng: v[1] })
      }
    }
  } else {
    const pace = scalars(streams.pace)
    if (pace.length > 1) {
      distanceSource = 'pace'
      let cum = 0
      dist = pace.map((p, i) => {
        const dt = i > 0 ? p.t - pace[i - 1].t : 0
        if (p.v > 0 && dt > 0) cum += (1000 / p.v) * dt
        return { t: p.t, d: cum }
      })
    }
  }
  if (dist.length < 2) return null

  return {
    dist,
    hr: scalars(streams.heartrate),
    altitude: scalars(streams.altitude),
    cadence: scalars(streams.cadence),
    ...(distanceSource === 'gps' ? { track } : {}),
    distanceSource,
    totalM: dist[dist.length - 1].d,
    durationS: dist[dist.length - 1].t - dist[0].t,
  }
}

/** Index of the first element with key >= target (binary search); arr.length when none. */
function lowerBound<T>(arr: T[], target: number, key: (x: T) => number): number {
  let lo = 0
  let hi = arr.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (key(arr[mid]) < target) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Time (s) at which the cumulative distance first reaches `d`, linearly interpolated. null outside the recorded range. */
export function timeAtDistance(series: RunSeries, d: number): number | null {
  const pts = series.dist
  if (d < pts[0].d - 1e-6 || d > series.totalM + 1e-6) return null
  const i = lowerBound(pts, d, (p) => p.d)
  if (i === 0) return pts[0].t
  const a = pts[i - 1]
  const b = pts[Math.min(i, pts.length - 1)]
  if (b.d === a.d) return b.t
  return a.t + ((d - a.d) / (b.d - a.d)) * (b.t - a.t)
}

/** Cumulative distance (m) at time t, linearly interpolated. null outside the recorded range. */
export function distanceAtTime(series: RunSeries, t: number): number | null {
  const pts = series.dist
  if (t < pts[0].t - 1e-9 || t > pts[pts.length - 1].t + 1e-9) return null
  const i = lowerBound(pts, t, (p) => p.t)
  if (i === 0) return pts[0].d
  const a = pts[i - 1]
  const b = pts[Math.min(i, pts.length - 1)]
  if (b.t === a.t) return b.d
  return a.d + ((t - a.t) / (b.t - a.t)) * (b.d - a.d)
}

/** Linear interpolation of a scalar stream at time t. null when t is farther than maxGapS from any sample. */
export function valueAtTime(stream: Scalar[], t: number, maxGapS = 10): number | null {
  if (!stream.length) return null
  const i = lowerBound(stream, t, (p) => p.t)
  if (i === 0) return stream[0].t - t <= maxGapS ? stream[0].v : null
  if (i === stream.length) {
    const last = stream[stream.length - 1]
    return t - last.t <= maxGapS ? last.v : null
  }
  const a = stream[i - 1]
  const b = stream[i]
  if (b.t === a.t) return b.v
  if (b.t - a.t > maxGapS * 2) return t - a.t <= maxGapS ? a.v : b.t - t <= maxGapS ? b.v : null
  return a.v + ((t - a.t) / (b.t - a.t)) * (b.v - a.v)
}

/**
 * Time-weighted mean of a scalar stream over [t0, t1] (trapezoids, edges interpolated).
 * null when the stream has no sample inside the window or near its edges.
 */
export function meanOverWindow(stream: Scalar[], t0: number, t1: number): number | null {
  if (!stream.length || t1 <= t0) return null
  const inside = stream.filter((p) => p.t > t0 && p.t < t1)
  const startV = valueAtTime(stream, t0)
  const endV = valueAtTime(stream, t1)
  const pts: Scalar[] = []
  if (startV != null) pts.push({ t: t0, v: startV })
  pts.push(...inside)
  if (endV != null) pts.push({ t: t1, v: endV })
  if (pts.length === 0) return null
  if (pts.length === 1) return pts[0].v
  let area = 0
  for (let i = 1; i < pts.length; i++) area += ((pts[i].v + pts[i - 1].v) / 2) * (pts[i].t - pts[i - 1].t)
  const span = pts[pts.length - 1].t - pts[0].t
  return span > 0 ? area / span : pts[0].v
}

/** Max of a scalar stream over [t0, t1] (edges interpolated). null when there is no data. */
export function maxOverWindow(stream: Scalar[], t0: number, t1: number): number | null {
  const vals = stream.filter((p) => p.t >= t0 && p.t <= t1).map((p) => p.v)
  const a = valueAtTime(stream, t0)
  const b = valueAtTime(stream, t1)
  if (a != null) vals.push(a)
  if (b != null) vals.push(b)
  return vals.length ? Math.max(...vals) : null
}
