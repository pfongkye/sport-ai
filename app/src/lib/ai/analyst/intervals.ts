import { distanceAtTime, type RunSeries } from './series'
import { bestNonOverlapping, measureByTime, type SegmentStats } from './segments'

export interface IntervalRep {
  /** 1-based set number (a set is a group of reps separated by short rests). */
  set: number
  /** 1-based rep number inside its set. */
  rep: number
  stats: SegmentStats
  /** True when the rep was cut to exactly the requested length; false when the detected stretch is reported as measured. */
  exactLength: boolean
  /** Recovery from the end of this rep to the start of the next one; null after the last rep. */
  restAfter: SegmentStats | null
}

export type IntervalDetection =
  | {
      detected: true
      reps: IntervalRep[]
      setCount: number
      repsPerSet: number[]
      /** Speed (m/s) that separates "work" from "rest". */
      thresholdMs: number
      /** Time and distance before the first rep and after the last one; null when there is none. */
      before: SegmentStats | null
      after: SegmentStats | null
    }
  | { detected: false; reason: 'no_speed_contrast' | 'fewer_than_2_reps' | 'too_short' }

const MIN_WORK_S = 4
const MERGE_GAP_S = 3

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** One-dimensional 2-means on speeds: the boundary between the slow and fast clusters. */
function splitSpeeds(speeds: number[]): { lo: number; hi: number; threshold: number } {
  const sorted = [...speeds].sort((a, b) => a - b)
  let lo = sorted[Math.floor(sorted.length * 0.05)]
  let hi = sorted[Math.floor(sorted.length * 0.95)]
  for (let i = 0; i < 25; i++) {
    const mid = (lo + hi) / 2
    const low = speeds.filter((s) => s <= mid)
    const high = speeds.filter((s) => s > mid)
    if (!low.length || !high.length) break
    lo = low.reduce((a, b) => a + b, 0) / low.length
    hi = high.reduce((a, b) => a + b, 0) / high.length
  }
  return { lo, hi, threshold: (lo + hi) / 2 }
}

/**
 * Find the hard efforts ("reps") and the recoveries between them from the speed profile.
 *
 * Speed comes from the distance series, sampled each second and smoothed over 3 s. The
 * work/rest boundary is the midpoint of two speed clusters (2-means). Rep boundaries are
 * interpolated at the crossing, so they are good to about 1 s. When `targetRepM` is given,
 * every detected rep that is long enough is cut to the fastest window of exactly that length
 * inside it (±10 m), so a 100 m rep is reported as 100.0 m. Rests are measured from the end of
 * one reported rep to the start of the next.
 */
export function detectIntervals(series: RunSeries, targetRepM?: number): IntervalDetection {
  const t0 = Math.ceil(series.dist[0].t)
  const tEnd = Math.floor(series.dist[series.dist.length - 1].t)
  if (tEnd - t0 < 20) return { detected: false, reason: 'too_short' }

  const ts: number[] = []
  const raw: number[] = []
  for (let t = t0; t <= tEnd; t++) {
    const a = distanceAtTime(series, Math.max(t - 1, t0))
    const b = distanceAtTime(series, Math.min(t + 1, tEnd))
    const span = Math.min(t + 1, tEnd) - Math.max(t - 1, t0)
    ts.push(t)
    raw.push(a != null && b != null && span > 0 ? (b - a) / span : 0)
  }
  const speed = raw.map((_, i) => {
    const w = raw.slice(Math.max(i - 1, 0), Math.min(i + 2, raw.length))
    return w.reduce((x, y) => x + y, 0) / w.length
  })

  const { lo, hi, threshold } = splitSpeeds(speed)
  if (!(hi >= lo * 1.4 && hi - lo >= 1)) return { detected: false, reason: 'no_speed_contrast' }

  // Work stretches: contiguous seconds above the threshold, edges interpolated at the crossing.
  const spans: { start: number; end: number }[] = []
  let start: number | null = null
  for (let i = 0; i < speed.length; i++) {
    const above = speed[i] > threshold
    if (above && start == null) {
      start = i === 0 ? ts[0] : ts[i - 1] + ((threshold - speed[i - 1]) / (speed[i] - speed[i - 1])) * (ts[i] - ts[i - 1])
    } else if (!above && start != null) {
      const end = ts[i - 1] + ((speed[i - 1] - threshold) / (speed[i - 1] - speed[i])) * (ts[i] - ts[i - 1])
      spans.push({ start, end })
      start = null
    }
  }
  if (start != null) spans.push({ start, end: ts[ts.length - 1] })

  const merged: { start: number; end: number }[] = []
  for (const s of spans) {
    const prev = merged[merged.length - 1]
    if (prev && s.start - prev.end < MERGE_GAP_S) prev.end = s.end
    else merged.push({ ...s })
  }
  const work = merged.filter((s) => s.end - s.start >= MIN_WORK_S)
  if (work.length < 2) return { detected: false, reason: 'fewer_than_2_reps' }

  // Optionally cut each rep to exactly targetRepM.
  const PAD_M = 10
  const reps: { stats: SegmentStats; exact: boolean }[] = []
  for (const w of work) {
    const measured = measureByTime(series, w.start, w.end)
    if (!measured) continue
    if (targetRepM && measured.distanceM + 2 * PAD_M >= targetRepM) {
      const cut = bestNonOverlapping(series, targetRepM, 1, 1, {
        fromM: measured.startM - PAD_M,
        toM: measured.endM + PAD_M,
      }).segments[0]
      if (cut) {
        reps.push({ stats: cut, exact: true })
        continue
      }
    }
    reps.push({ stats: measured, exact: false })
  }
  if (reps.length < 2) return { detected: false, reason: 'fewer_than_2_reps' }

  const rests = reps.slice(1).map((r, i) => r.stats.startS - reps[i].stats.endS)
  const m = median(rests)
  const breaks = rests.map((r) => r >= m * 2.5 && r - m >= 15)

  const out: IntervalRep[] = []
  let set = 1
  let rep = 0
  reps.forEach((r, i) => {
    if (i > 0 && breaks[i - 1]) {
      set++
      rep = 0
    }
    rep++
    out.push({
      set,
      rep,
      stats: r.stats,
      exactLength: r.exact,
      restAfter: i < reps.length - 1 ? measureByTime(series, r.stats.endS, reps[i + 1].stats.startS) : null,
    })
  })

  const repsPerSet: number[] = []
  for (const r of out) repsPerSet[r.set - 1] = r.rep

  const first = reps[0].stats
  const last = reps[reps.length - 1].stats
  return {
    detected: true,
    reps: out,
    setCount: set,
    repsPerSet,
    thresholdMs: threshold,
    before: first.startS - series.dist[0].t > 1 ? measureByTime(series, series.dist[0].t, first.startS) : null,
    after: series.dist[series.dist.length - 1].t - last.endS > 1 ? measureByTime(series, last.endS, series.dist[series.dist.length - 1].t) : null,
  }
}
