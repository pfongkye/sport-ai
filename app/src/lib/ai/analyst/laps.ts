import type { LapSplit } from '@/types/activity'

/**
 * Only the LAST recorded lap can be a leftover: when the run stops partway through an auto lap
 * (the last 0.3 km of a 10.3 km run with 1 km laps). It is a leftover when it is shorter than
 * this share of the median of the other laps. Manual laps of different lengths (2.4 km, 1.7 km,
 * 4.6 km in an interval session) are never left out: comparing every lap to the median would
 * drop real laps.
 */
export const PARTIAL_LAP_RATIO = 0.5
export const MAX_RANKED_LAPS = 50

export type LapOrder = 'fastest' | 'slowest'

export interface LapRanking {
  /** Best first for 'fastest', worst first for 'slowest'. Original lap numbers are kept in `lapIndex`. */
  ranked: LapSplit[]
  /** Laps left out of the ranking because they are partial laps. */
  excludedPartial: number
  /** Full laps left out because their pace is outside the asked filter. */
  outsideFilter: number
  /** Over the laps that pass the filter, whatever the order asked. null when no lap passes. */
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

/** Laps with a time and a distance, split into full laps and a partial last lap (see PARTIAL_LAP_RATIO). */
export function splitFullLaps(laps: LapSplit[]): { full: LapSplit[]; partial: LapSplit[]; usualDistanceM: number | null } {
  const usable = laps.filter((l) => l.distanceM > 0 && l.durationS > 0)
  if (!usable.length) return { full: [], partial: [], usualDistanceM: null }
  const ordered = [...usable].sort((a, b) => a.startTimeS - b.startTimeS || a.lapIndex - b.lapIndex)
  const last = ordered[ordered.length - 1]
  const others = ordered.slice(0, -1)
  const usual = median((others.length >= 2 ? others : ordered).map((l) => l.distanceM))
  const lastIsPartial = others.length >= 2 && last.distanceM < usual * PARTIAL_LAP_RATIO
  const full = lastIsPartial ? others : ordered
  return { full, partial: lastIsPartial ? [last] : [], usualDistanceM: usual }
}

/**
 * Pace limits in s/km, inclusive. "Under 5 min/km" is { maxPaceSPerKm: 300 }: a lap at exactly
 * 5:00 /km is kept, 5:01 is not. Compared on the pace from stored time and distance.
 */
export interface PaceFilter {
  maxPaceSPerKm?: number | null
  minPaceSPerKm?: number | null
}

export function inPaceFilter(l: LapSplit, f: PaceFilter): boolean {
  const p = lapPaceSPerKm(l)
  if (f.maxPaceSPerKm != null && p > f.maxPaceSPerKm + 1e-9) return false
  if (f.minPaceSPerKm != null && p < f.minPaceSPerKm - 1e-9) return false
  return true
}

/**
 * Rank laps by pace. Ranking is done here, never by the model: a lap with no time or distance
 * is ignored, a partial last lap is left out, laps outside the pace filter are left out, and
 * equal paces keep the earlier lap first.
 */
export function rankLaps(laps: LapSplit[], order: LapOrder, top: number, filter: PaceFilter = {}): LapRanking {
  const { full: all, partial } = splitFullLaps(laps)
  const full = all.filter((l) => inPaceFilter(l, filter))
  const byFastest = [...full].sort((a, b) => lapPaceSPerKm(a) - lapPaceSPerKm(b) || a.lapIndex - b.lapIndex)
  const slowFirst = [...full].sort((a, b) => lapPaceSPerKm(b) - lapPaceSPerKm(a) || a.lapIndex - b.lapIndex)
  const n = Math.min(Math.max(Math.trunc(top), 1), MAX_RANKED_LAPS)
  return {
    ranked: (order === 'fastest' ? byFastest : slowFirst).slice(0, n),
    excludedPartial: partial.length,
    outsideFilter: all.length - full.length,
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
export function selectLaps(
  laps: LapSplit[],
  order: LapOrder,
  top: number,
  sortBy: LapSortBy = 'lap',
  filter: PaceFilter = {}
): LapSelection {
  const ranking = rankLaps(laps, order, top, filter)
  const ranks = new Map(ranking.ranked.map((l, i) => [l.lapIndex, i + 1] as const))
  const shown = sortBy === 'pace' ? ranking.ranked : [...ranking.ranked].sort((a, b) => a.lapIndex - b.lapIndex)
  return { ...ranking, shown, ranks }
}

/**
 * Read a pace limit the athlete gave: "5:00" or "5" (minutes) per km, or per mile when
 * `perMile`. Returns s/km, or null when the text is not a pace (never a guess).
 */
export function parsePaceLimit(text: unknown, perMile = false): number | null {
  if (typeof text !== 'string' && typeof text !== 'number') return null
  const t = String(text).trim().replace(',', '.')
  let seconds: number | null = null
  const mmss = /^(\d{1,2}):([0-5]\d)$/.exec(t)
  if (mmss) seconds = Number(mmss[1]) * 60 + Number(mmss[2])
  else if (/^\d{1,2}(\.\d+)?$/.test(t)) seconds = Number(t) * 60
  if (seconds == null || seconds < 60 || seconds > 30 * 60) return null
  return perMile ? seconds / 1.609344 : seconds
}
