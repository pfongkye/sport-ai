import type { AnalystTable } from '@/lib/ai/analyst/table-block'

/** Fewest and most runs one comparison takes (the reference counts). Same limits as the coach tool. */
export { MIN_COMPARE_RUNS, MAX_COMPARE_RUNS } from '@/lib/ai/analyst/compare'

/** Segment lengths offered for "fastest stretch", in metres. Only those every compared run covers are returned. */
export const FASTEST_LENGTHS_M = [400, 1000, 1609, 5000, 10000] as const

export interface CompareRunInfo {
  id: string
  /** Position in the comparison: 0 is the reference. Chart series keys are `s${index}` (never run ids, AGENTS #107). */
  index: number
  /** Short label for chips, legends and column headers ("2026-05-03", plus the time when two runs share a day). */
  label: string
  date: string
  time: string
  name: string | null
  distanceM: number | null
  durationS: number | null
  isReference: boolean
}

export interface CompareNotCompared {
  id: string
  label: string
  reason: 'no_distance_data'
  /** The reason as a sentence in the athlete's language. */
  message: string
}

/**
 * Curves along the distance, one point every `stepM` metres, one array per run (same order as
 * `runs`). null where a run has no value (it stopped earlier, or the stream has no data there).
 * Distance and paces are in the athlete's units.
 */
export interface CompareCurves {
  version: 1
  unit: 'km' | 'mi'
  altitudeUnit: 'm' | 'ft'
  stepM: number
  /** Distance of each point from the start, in `unit`. */
  distance: number[]
  /** Run ids in series order (same order as `keys`, `labels` and the value arrays). */
  runIds: string[]
  /** Chart series keys, positional: `s0..sN`. */
  keys: string[]
  labels: string[]
  /** Seconds per `unit`, smoothed over a window around each point. */
  pace: (number | null)[][]
  /** Beats per minute, smoothed the same way. */
  hr: (number | null)[][]
  /** In `altitudeUnit`. */
  altitude: (number | null)[][]
  /** Elapsed time minus the reference's elapsed time at the same distance, in seconds. Plus = slower. 0 for the reference. */
  gapS: (number | null)[][]
  /** True when no run has any heart rate sample (the chart is then not offered). */
  hasHr: boolean
  hasAltitude: boolean
}

export interface CompareFastest {
  lengthM: number
  table: AnalystTable
}

export interface ComparePayload {
  version: 1
  /** Every requested run, reference first. */
  runs: CompareRunInfo[]
  summary: AnalystTable
  /** Per km (or mile) pace of each run. null when fewer than two runs have a track. */
  splits: AnalystTable | null
  /** Recorded laps side by side. null unless every run has recorded laps of the same length. */
  laps: AnalystTable | null
  /** Best stretch of each length that at least two runs cover. */
  fastest: CompareFastest[]
  curves: CompareCurves | null
  /** Runs left out of the charts and tables built from the track, with why. Never dropped silently. */
  notCompared: CompareNotCompared[]
}
