import type { LapSplit } from '@/types/activity'
import { lapPaceSPerKm, splitFullLaps } from './laps'
import { measureByDistance, type SegmentStats } from './segments'
import type { RunSeries } from './series'
import { distanceMarginsM } from './search-margins'
import type { SearchableRun } from './search'

/** Fewest and most runs one comparison takes. */
export const MIN_COMPARE_RUNS = 2
export const MAX_COMPARE_RUNS = 6

export type NotComparedReason = 'too_short' | 'no_distance_data'

export interface MeasuredRun<T extends SearchableRun> {
  run: T
  /** Best window of the asked length in this run; null when it could not be measured. */
  segment: SegmentStats | null
  reason: NotComparedReason | null
}

export interface SegmentComparison<T extends SearchableRun> {
  /** Compared runs in the order given (latest first). */
  rows: { run: T; segment: SegmentStats; gapS: number }[]
  best: T | null
  /** Runs left out, with why. Never dropped silently. */
  notCompared: { run: T; reason: NotComparedReason }[]
}

/** Compare the best window of one length across runs. The gap is against the fastest run. */
export function compareSegments<T extends SearchableRun>(measured: MeasuredRun<T>[]): SegmentComparison<T> {
  const ok = measured.filter((m): m is MeasuredRun<T> & { segment: SegmentStats } => m.segment != null)
  const fastest = ok.length ? Math.min(...ok.map((m) => m.segment.durationS)) : 0
  const bestRun = ok.find((m) => m.segment.durationS === fastest)?.run ?? null
  return {
    rows: ok.map((m) => ({ run: m.run, segment: m.segment, gapS: m.segment.durationS - fastest })),
    best: bestRun,
    notCompared: measured.filter((m) => m.segment == null).map((m) => ({ run: m.run, reason: m.reason ?? 'no_distance_data' })),
  }
}

export type LapComparison<T extends SearchableRun & { laps: LapSplit[] }> =
  | {
      comparable: true
      /** The lap length all runs share (median of the first run's full laps). */
      lapLengthM: number
      /** Lap numbers, as the watch counted them (from 1), that at least one run has as a full lap. */
      lapNumbers: number[]
      /** paces[row][run] in s/km; null where that run has no full lap with that number. */
      paces: (number | null)[][]
      /** Fastest full lap of each run. */
      bestLap: ({ lapIndex: number; paceSPerKm: number } | null)[]
    }
  | { comparable: false; reason: 'missing_laps'; runs: T[] }
  | { comparable: false; reason: 'lap_length_differs'; lapLengths: { run: T; lapLengthM: number }[] }

/**
 * Compare recorded laps lap by lap. Laps are only comparable when every run has recorded laps
 * and the usual lap length is the same (the `match` margin of the distance table): 1 km laps
 * against mile laps are refused, never converted or guessed.
 */
export function compareLaps<T extends SearchableRun & { laps: LapSplit[] }>(runs: T[]): LapComparison<T> {
  const missing = runs.filter((r) => r.laps.length < 2)
  if (missing.length) return { comparable: false, reason: 'missing_laps', runs: missing }

  const split = runs.map((r) => ({ run: r, ...splitFullLaps(r.laps) }))
  const lengths = split.map((s) => ({ run: s.run, lapLengthM: s.usualDistanceM ?? 0 }))
  const ref = lengths[0].lapLengthM
  const margin = distanceMarginsM(ref).match
  if (!ref || lengths.some((l) => Math.abs(l.lapLengthM - ref) > margin)) {
    return { comparable: false, reason: 'lap_length_differs', lapLengths: lengths }
  }

  const numbers = [...new Set(split.flatMap((s) => s.full.map((l) => l.lapIndex)))].sort((a, b) => a - b)
  const paces = numbers.map((n) =>
    split.map((s) => {
      const lap = s.full.find((l) => l.lapIndex === n)
      return lap ? lapPaceSPerKm(lap) : null
    })
  )
  const bestLap = split.map((s) => {
    let best: { lapIndex: number; paceSPerKm: number } | null = null
    for (const l of s.full) {
      const p = lapPaceSPerKm(l)
      if (!best || p < best.paceSPerKm || (p === best.paceSPerKm && l.lapIndex < best.lapIndex)) best = { lapIndex: l.lapIndex, paceSPerKm: p }
    }
    return best
  })
  return { comparable: true, lapLengthM: ref, lapNumbers: numbers, paces, bestLap }
}

/** More reference laps than this is refused: the table would be unreadable and a sign the request is not about laps. */
export const MAX_REFERENCE_SEGMENTS = 60

/** One recorded lap of the reference run, placed by distance from the start. */
export interface ReferenceSegment {
  lapIndex: number
  startM: number
  endM: number
  distanceM: number
  durationS: number
  paceSPerKm: number
  avgHrBpm: number | null
}

/**
 * The recorded laps of a run as distance ranges, back to back from the start: lap 1 is
 * 0 to its distance, lap 2 starts where lap 1 ended, and so on (in the order the watch recorded
 * them). Laps without a time or a distance are skipped. This is what "the same segments" means
 * when a run has recorded laps and another one does not: the same distances, not fixed 1 km splits.
 */
export function referenceSegments(laps: LapSplit[]): ReferenceSegment[] {
  const ordered = [...laps].sort((a, b) => a.startTimeS - b.startTimeS || a.lapIndex - b.lapIndex)
  const out: ReferenceSegment[] = []
  let at = 0
  for (const l of ordered) {
    if (!(l.distanceM > 0) || !(l.durationS > 0)) continue
    out.push({
      lapIndex: l.lapIndex,
      startM: at,
      endM: at + l.distanceM,
      distanceM: l.distanceM,
      durationS: l.durationS,
      paceSPerKm: (l.durationS / l.distanceM) * 1000,
      avgHrBpm: l.avgHrBpm ?? null,
    })
    at += l.distanceM
  }
  return out
}

export interface ReferenceColumn<T extends SearchableRun> {
  run: T
  /** One entry per reference segment; null where the run does not cover that distance. */
  measures: (SegmentStats | null)[]
  /** How far the run's distance series reaches. */
  coveredM: number
  /** Measured minus reported distance, in %; null when either is missing. */
  driftPct: number | null
}

export interface ReferenceComparison<T extends SearchableRun> {
  reference: T
  segments: ReferenceSegment[]
  /** Runs measured over the reference's distances. */
  others: ReferenceColumn<T>[]
  /** Runs with no GPS and no pace stream: not compared. */
  notCompared: { run: T; reason: 'no_distance_data' }[]
  /** True when only some of the reference laps are compared (the total row covers only those). */
  subset?: boolean
}

/** Measure each other run over the distance ranges of the reference run's recorded laps. */
export function compareToReferenceLaps<T extends SearchableRun>(
  reference: T,
  laps: LapSplit[],
  others: { run: T; series: RunSeries | null }[],
  /** Only these lap numbers (the others still position the laps by distance). null = all. */
  only: number[] | null = null
): ReferenceComparison<T> {
  const segments = referenceSegments(laps).filter((s) => only == null || only.includes(s.lapIndex))
  const columns: ReferenceColumn<T>[] = []
  const notCompared: ReferenceComparison<T>['notCompared'] = []
  for (const o of others) {
    if (!o.series) {
      notCompared.push({ run: o.run, reason: 'no_distance_data' })
      continue
    }
    const series = o.series
    columns.push({
      run: o.run,
      measures: segments.map((s) => measureByDistance(series, s.startM, s.endM)),
      coveredM: series.totalM,
      driftPct: o.run.distanceM && o.run.distanceM > 0 ? ((series.totalM - o.run.distanceM) / o.run.distanceM) * 100 : null,
    })
  }
  return { reference, segments, others: columns, notCompared, subset: only != null && only.length < referenceSegments(laps).length }
}
