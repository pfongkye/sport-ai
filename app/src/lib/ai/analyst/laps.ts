import type { LapSplit } from '@/types/activity'

/** A lap shorter than this share of the usual lap is a leftover (the last 0.2 km of a run) and is not ranked. */
export const PARTIAL_LAP_RATIO = 0.9
export const MAX_RANKED_LAPS = 50

export type LapOrder = 'fastest' | 'slowest'

export interface LapRanking {
  /** Best first for 'fastest', worst first for 'slowest'. Original lap numbers are kept in `lapIndex`. */
  ranked: LapSplit[]
  /** Laps left out of the ranking because they are partial laps. */
  excludedPartial: number
  /** Over all full laps, whatever the order asked. null when no lap can be ranked. */
  fastest: LapSplit | null
  slowest: LapSplit | null
}

/** Seconds per km from the stored duration and distance (not the rounded stored pace). */
export function lapPaceSPerKm(l: LapSplit): number {
  return (l.durationS / l.distanceM) * 1000
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Laps with a time and a distance, split into full laps and partial leftovers (under 90% of the median lap, judged from 3 laps). */
export function splitFullLaps(laps: LapSplit[]): { full: LapSplit[]; partial: LapSplit[]; usualDistanceM: number | null } {
  const usable = laps.filter((l) => l.distanceM > 0 && l.durationS > 0)
  const usual = usable.length >= 3 ? median(usable.map((l) => l.distanceM)) : usable.length ? median(usable.map((l) => l.distanceM)) : 0
  const judge = usable.length >= 3
  const full = usable.filter((l) => !judge || l.distanceM >= usual * PARTIAL_LAP_RATIO)
  return { full, partial: usable.filter((l) => !full.includes(l)), usualDistanceM: usable.length ? usual : null }
}

/**
 * Rank laps by pace. Ranking is done here, never by the model: a lap with no time or distance
 * is ignored, a partial lap (under 90% of the median lap distance, only judged when there are
 * at least 3 laps) is left out, and equal paces keep the earlier lap first.
 */
export function rankLaps(laps: LapSplit[], order: LapOrder, top: number): LapRanking {
  const { full, partial } = splitFullLaps(laps)
  const byFastest = [...full].sort((a, b) => lapPaceSPerKm(a) - lapPaceSPerKm(b) || a.lapIndex - b.lapIndex)
  const slowFirst = [...full].sort((a, b) => lapPaceSPerKm(b) - lapPaceSPerKm(a) || a.lapIndex - b.lapIndex)
  const n = Math.min(Math.max(Math.trunc(top), 1), MAX_RANKED_LAPS)
  return {
    ranked: (order === 'fastest' ? byFastest : slowFirst).slice(0, n),
    excludedPartial: partial.length,
    fastest: byFastest[0] ?? null,
    slowest: slowFirst[0] ?? null,
  }
}

/** How the selected laps are listed: in lap order (the default) or sorted by pace (best first for 'fastest', worst first for 'slowest'). */
export type LapSortBy = 'lap' | 'pace'

export interface LapSelection extends LapRanking {
  /** The selected laps in the order to show them. */
  shown: LapSplit[]
  /** Position by pace in the whole run (1 = fastest for 'fastest', slowest for 'slowest'), by lap number. */
  ranks: Map<number, number>
}

/**
 * Pick the fastest or slowest `top` laps and order them for display. Selection is always by
 * pace; display is in lap order unless `sortBy` is 'pace' (the athlete asked for an order).
 */
export function selectLaps(laps: LapSplit[], order: LapOrder, top: number, sortBy: LapSortBy = 'lap'): LapSelection {
  const ranking = rankLaps(laps, order, top)
  const ranks = new Map(ranking.ranked.map((l, i) => [l.lapIndex, i + 1] as const))
  const shown = sortBy === 'pace' ? ranking.ranked : [...ranking.ranked].sort((a, b) => a.lapIndex - b.lapIndex)
  return { ...ranking, shown, ranks }
}
