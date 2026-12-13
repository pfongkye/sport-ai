/**
 * Find the run an athlete means from a description (distance, duration, name, date, time of
 * day). Pure: no database. Margins come from the fixed tables in search-margins.ts. Rules:
 *
 * - A run within the `match` margin of what was asked is a match. If the latest run that fits
 *   at all (`fit` margin) is a match, it is returned.
 * - If the latest fitting run only fits loosely (for example 9.5 km for "my 10 km run"), and
 *   the next fitting run is within the `match` margin of its size, the latest is returned.
 *   Otherwise the athlete gets a list, latest first, and chooses.
 * - Hard filters (date, time of day, start time, name) narrow the list first. Two runs on one
 *   date or at one time of day are always listed, never guessed.
 * - Nothing within the `fit` margin gives the closest runs, so the athlete can correct the
 *   request. A run is never returned when it is far from what was asked.
 */

import { distanceMarginsM, durationMarginsS } from './search-margins'

export interface SearchableRun {
  id: string
  startedAt: string
  /** Local calendar day, YYYY-MM-DD. */
  localDate: string
  /** Local start time, HH:mm. */
  localTime: string
  distanceM: number | null
  durationS: number | null
  /** Activity name or note (Strava stores the title here). */
  name: string | null
}

export type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night'

export interface RunQuery {
  distanceM: number | null
  durationS: number | null
  /** Word that must appear in the activity name. */
  text: string | null
  /** Exact local day. */
  date: string | null
  dateFrom: string | null
  dateTo: string | null
  timeOfDay: TimeOfDay | null
  /** Local start time HH:mm, matched within 60 minutes. */
  startTime: string | null
}

export const MAX_CANDIDATES = 5

const START_TIME_WINDOW_MIN = 60

export type PickResult<T extends SearchableRun> =
  | {
      kind: 'single'
      run: T
      /** 'exact': within the `match` margin (or nothing numeric was asked). 'approximate': closest fit, say so. */
      match: 'exact' | 'approximate'
      why: 'latest' | 'within_margin' | 'similar_to_next' | 'only_fit'
    }
  | { kind: 'ambiguous'; candidates: T[] }
  | { kind: 'none'; nearest: T[] }

function norm(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function hourOf(localTime: string): number {
  return Number(localTime.slice(0, 2))
}

function minutesOf(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h < 24 && min < 60 ? h * 60 + min : null
}

export function inTimeOfDay(localTime: string, bucket: TimeOfDay): boolean {
  const h = hourOf(localTime)
  switch (bucket) {
    case 'morning':
      return h >= 5 && h < 12
    case 'afternoon':
      return h >= 12 && h < 17
    case 'evening':
      return h >= 17 && h < 22
    case 'night':
      return h >= 22 || h < 5
  }
}

function passesHardFilters(r: SearchableRun, q: RunQuery): boolean {
  if (q.date && r.localDate !== q.date) return false
  if (q.dateFrom && r.localDate < q.dateFrom) return false
  if (q.dateTo && r.localDate > q.dateTo) return false
  if (q.timeOfDay && !inTimeOfDay(r.localTime, q.timeOfDay)) return false
  if (q.startTime) {
    const want = minutesOf(q.startTime)
    const have = minutesOf(r.localTime)
    if (want != null && have != null && Math.abs(want - have) > START_TIME_WINDOW_MIN) return false
  }
  if (q.text && !norm(r.name ?? '').includes(norm(q.text))) return false
  return true
}

/** How far a run is from what was asked, in units of the `fit` margin (0 = exact, 1 = at the edge of fitting); Infinity when a value is missing. */
function distanceScore(r: SearchableRun, q: RunQuery): number {
  let score = 0
  if (q.distanceM) {
    score += r.distanceM ? Math.abs(r.distanceM - q.distanceM) / distanceMarginsM(q.distanceM).fit : Infinity
  }
  if (q.durationS) {
    score += r.durationS ? Math.abs(r.durationS - q.durationS) / durationMarginsS(q.durationS).fit : Infinity
  }
  return score
}

function withinAll(r: SearchableRun, q: RunQuery, level: 'match' | 'fit'): boolean {
  if (q.distanceM) {
    if (!r.distanceM || Math.abs(r.distanceM - q.distanceM) > distanceMarginsM(q.distanceM)[level]) return false
  }
  if (q.durationS) {
    if (!r.durationS || Math.abs(r.durationS - q.durationS) > durationMarginsS(q.durationS)[level]) return false
  }
  return true
}

/** True when two runs are about the same size: within the `match` margin of the first one (distance first, then duration). */
function similar(a: SearchableRun, b: SearchableRun, q: RunQuery): boolean {
  const byDistance = () => !!(a.distanceM && b.distanceM) && Math.abs(b.distanceM! - a.distanceM!) <= distanceMarginsM(a.distanceM!).match
  const byDuration = () => !!(a.durationS && b.durationS) && Math.abs(b.durationS! - a.durationS!) <= durationMarginsS(a.durationS!).match
  if (q.distanceM && a.distanceM && b.distanceM) return byDistance()
  if (q.durationS && a.durationS && b.durationS) return byDuration()
  // No numeric criterion: compare distances when both exist, else treat as different.
  return byDistance()
}

export function pickRun<T extends SearchableRun>(runs: T[], q: RunQuery): PickResult<T> {
  const sorted = [...runs].sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0))
  const filtered = sorted.filter((r) => passesHardFilters(r, q))
  if (!filtered.length) return { kind: 'none', nearest: [] }

  const numeric = !!(q.distanceM || q.durationS)
  // Several runs on one day or at one time of day are different sessions: always ask.
  const sessionFilter = !!(q.date || q.timeOfDay || q.startTime)

  if (!numeric) {
    if (filtered.length === 1) return { kind: 'single', run: filtered[0], match: 'exact', why: 'only_fit' }
    const noCriteria = !q.date && !q.dateFrom && !q.dateTo && !q.timeOfDay && !q.startTime && !q.text
    if (noCriteria) return { kind: 'single', run: filtered[0], match: 'exact', why: 'latest' }
    if (!sessionFilter && similar(filtered[0], filtered[1], q)) {
      return { kind: 'single', run: filtered[0], match: 'exact', why: 'similar_to_next' }
    }
    return { kind: 'ambiguous', candidates: filtered.slice(0, MAX_CANDIDATES) }
  }

  const fitting = filtered.filter((r) => withinAll(r, q, 'fit'))
  if (!fitting.length) {
    const nearest = [...filtered]
      .map((r) => ({ r, s: distanceScore(r, q) }))
      .filter((x) => Number.isFinite(x.s))
      .sort((a, b) => a.s - b.s)
      .slice(0, 3)
      .map((x) => x.r)
    return { kind: 'none', nearest }
  }

  const latest = fitting[0]
  if (withinAll(latest, q, 'match')) return { kind: 'single', run: latest, match: 'exact', why: 'within_margin' }
  if (fitting.length === 1) return { kind: 'single', run: latest, match: 'approximate', why: 'only_fit' }
  if (!sessionFilter && similar(latest, fitting[1], q)) {
    return { kind: 'single', run: latest, match: 'approximate', why: 'similar_to_next' }
  }
  return { kind: 'ambiguous', candidates: fitting.slice(0, MAX_CANDIDATES) }
}
