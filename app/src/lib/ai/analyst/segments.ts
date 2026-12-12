import {
  distanceAtTime,
  maxOverWindow,
  meanOverWindow,
  timeAtDistance,
  valueAtTime,
  type RunSeries,
} from './series'

/** Measured values for one stretch of the run. Heart rate, elevation and cadence are null when the stream has no data there. */
export interface SegmentStats {
  startM: number
  endM: number
  distanceM: number
  startS: number
  endS: number
  durationS: number
  /** Seconds per km over the segment; null when the segment covers no distance. */
  paceSPerKm: number | null
  avgHrBpm: number | null
  maxHrBpm: number | null
  hrStartBpm: number | null
  hrEndBpm: number | null
  /** End altitude minus start altitude (net change, not the sum of small ups and downs which is GPS noise). */
  elevationDeltaM: number | null
  avgCadence: number | null
}

/** Measure the stretch between two times. null when the times fall outside the recording. */
export function measureByTime(series: RunSeries, startS: number, endS: number): SegmentStats | null {
  if (!(endS > startS)) return null
  const d0 = distanceAtTime(series, startS)
  const d1 = distanceAtTime(series, endS)
  if (d0 == null || d1 == null) return null
  const distanceM = d1 - d0
  const durationS = endS - startS
  const a0 = valueAtTime(series.altitude, startS)
  const a1 = valueAtTime(series.altitude, endS)
  return {
    startM: d0,
    endM: d1,
    distanceM,
    startS,
    endS,
    durationS,
    paceSPerKm: distanceM > 0 ? (durationS / distanceM) * 1000 : null,
    avgHrBpm: meanOverWindow(series.hr, startS, endS),
    maxHrBpm: maxOverWindow(series.hr, startS, endS),
    hrStartBpm: valueAtTime(series.hr, startS),
    hrEndBpm: valueAtTime(series.hr, endS),
    elevationDeltaM: a0 != null && a1 != null ? a1 - a0 : null,
    avgCadence: meanOverWindow(series.cadence, startS, endS),
  }
}

/** Measure the stretch between two cumulative distances (metres from the start of the recording). */
export function measureByDistance(series: RunSeries, startM: number, endM: number): SegmentStats | null {
  if (!(endM > startM)) return null
  const t0 = timeAtDistance(series, startM)
  const t1 = timeAtDistance(series, endM)
  if (t0 == null || t1 == null || t1 <= t0) return null
  const stats = measureByTime(series, t0, t1)
  if (!stats) return null
  // Distance is the requested one exactly; avoid float drift from the round trip.
  return { ...stats, startM, endM, distanceM: endM - startM, paceSPerKm: ((t1 - t0) / (endM - startM)) * 1000 }
}

export interface BestWindows {
  segments: SegmentStats[]
  /** How many were asked for; segments.length is lower when the run has no room for that many without overlap. */
  requested: number
}

/**
 * The set of `count` windows of exactly `lengthM` metres that do not overlap each other and
 * have the lowest total time, returned in the order they were run. Candidates start every
 * `stepM` metres and the best set is found exactly (dynamic programming over the start
 * positions), so a run that has room for `count` windows always returns `count` of them.
 * When it has no room, the largest number that fits is returned and `requested` tells how
 * many were asked for.
 */
export function bestNonOverlapping(
  series: RunSeries,
  lengthM: number,
  count: number,
  stepM = 2,
  withinM?: { fromM: number; toM: number }
): BestWindows {
  const from = Math.max(withinM?.fromM ?? 0, 0)
  const to = Math.min(withinM?.toM ?? series.totalM, series.totalM)
  const starts: number[] = []
  const times: number[] = []
  for (let s = from; s + lengthM <= to + 1e-6; s += stepM) {
    const t0 = timeAtDistance(series, s)
    const t1 = timeAtDistance(series, s + lengthM)
    if (t0 != null && t1 != null && t1 > t0) {
      starts.push(s)
      times.push(t1 - t0)
    }
  }
  const n = starts.length
  if (n === 0 || count < 1) return { segments: [], requested: count }

  // f[k][i]: lowest total time of k windows whose last one starts at candidate i.
  // prefix[k][i]: lowest f[k][j] over j < i, with its index (j = -1 when none).
  const K = Math.min(count, Math.floor((to - from) / lengthM) + 1)
  const f: number[][] = Array.from({ length: K + 1 }, () => new Array<number>(n).fill(Infinity))
  const parent: number[][] = Array.from({ length: K + 1 }, () => new Array<number>(n).fill(-1))
  const bestPrefix: { v: number; idx: number }[][] = Array.from({ length: K + 1 }, () =>
    new Array(n + 1).fill(null).map(() => ({ v: Infinity, idx: -1 }))
  )
  let compat = 0 // number of candidates that start at or before starts[i] - lengthM
  for (let i = 0; i < n; i++) {
    while (compat < n && starts[compat] <= starts[i] - lengthM + 1e-9) compat++
    f[1][i] = times[i]
    for (let k = 2; k <= K; k++) {
      const p = bestPrefix[k - 1][compat]
      if (p.idx >= 0) {
        f[k][i] = p.v + times[i]
        parent[k][i] = p.idx
      }
    }
    // extend the prefix minima with candidate i (prefix of length i + 1)
    for (let k = 1; k <= K; k++) {
      const prev = bestPrefix[k][i]
      bestPrefix[k][i + 1] = f[k][i] < prev.v ? { v: f[k][i], idx: i } : prev
    }
  }

  let kBest = 0
  for (let k = K; k >= 1; k--) {
    if (bestPrefix[k][n].idx >= 0) {
      kBest = k
      break
    }
  }
  if (kBest === 0) return { segments: [], requested: count }

  const chosen: number[] = []
  let idx = bestPrefix[kBest][n].idx
  for (let k = kBest; k >= 1 && idx >= 0; k--) {
    chosen.push(starts[idx])
    idx = parent[k][idx]
  }
  chosen.reverse()

  const segments: SegmentStats[] = []
  for (const s of chosen) {
    const m = measureByDistance(series, s, s + lengthM)
    if (m) segments.push(m)
  }
  return { segments, requested: count }
}

/** Consecutive segments of `stepM` metres from `fromM` to `toM` (the last one may be shorter). */
export function sampleEvery(series: RunSeries, stepM: number, fromM: number, toM: number): SegmentStats[] {
  const out: SegmentStats[] = []
  const end = Math.min(toM, series.totalM)
  for (let s = Math.max(fromM, 0); s < end - 1e-6; s += stepM) {
    const m = measureByDistance(series, s, Math.min(s + stepM, end))
    if (m) out.push(m)
  }
  return out
}
