import type { LapSplit } from '@/types/activity'
import { lapPaceSPerKm, splitFullLaps } from './laps'
import type { SegmentStats } from './segments'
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
