/**
 * "Hide paces slower than X" for the activity pace chart. Pure and client-safe. Paces are in
 * seconds per km; a larger number is slower. Stops and GPS drops make huge values (166:40 /km),
 * which flatten the rest of the curve; hiding them lets the axis fit the running part.
 */

/** Slider step, in seconds per km. */
export const PACE_FILTER_STEP_S = 5
/** The slider never goes above this (30:00 /km): slower values are stops, not paces. */
export const PACE_FILTER_MAX_S = 1800
/** Nor below this (2:00 /km). */
export const PACE_FILTER_MIN_S = 120

export interface PaceFilterBounds {
  /** Fastest limit the slider offers (s/km). */
  min: number
  /** Slowest limit before "no limit" (s/km). */
  max: number
}

/**
 * Slider range for a run: from the 5th percentile of its paces (rounded down to a step) to its
 * slowest pace (rounded up, at most 30:00 /km). null when there is no spread to filter.
 */
export function paceFilterBounds(values: number[]): PaceFilterBounds | null {
  const v = values.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b)
  if (v.length < 2) return null
  const step = PACE_FILTER_STEP_S
  const p5 = v[Math.floor((v.length - 1) * 0.05)]
  if (v[v.length - 1] - p5 < step) return null // nearly constant pace: nothing to filter
  const min = Math.max(PACE_FILTER_MIN_S, Math.floor(p5 / step) * step)
  const max = Math.min(PACE_FILTER_MAX_S, Math.ceil(v[v.length - 1] / step) * step)
  return max - min >= step ? { min, max } : null
}

/** Points slower than `limit` become null (a gap in the line). `limit` null keeps everything. */
export function applyPaceLimit<T extends { v: number }>(data: T[], limit: number | null): (Omit<T, 'v'> & { v: number | null })[] {
  if (limit == null) return data
  return data.map((d) => (d.v > limit ? { ...d, v: null } : d))
}

/** Share of points hidden by `limit`, as a whole percent (0 when none or no limit). */
export function hiddenShare(values: number[], limit: number | null): number {
  if (limit == null || !values.length) return 0
  return Math.round((values.filter((v) => v > limit).length / values.length) * 100)
}
