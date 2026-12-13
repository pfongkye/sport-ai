/**
 * Fixed tables that decide which runs fit a description. Nothing here is computed from a
 * percentage at run time: change a value in a table and the search changes, tests included.
 *
 * Two margins per band, both absolute (km or minutes) around what the athlete asked:
 * - match: the run is what the athlete means (a recorded 10.1 km is "my 10 km run").
 * - fit:   the run is close enough to be offered, but the athlete must confirm unless the
 *          next run is about the same (see pickRun).
 * The same `match` margin also decides when two runs are "about the same" size.
 *
 * Watch distance runs a little long on race days (the course is measured on the shortest
 * line, the watch is not), which is why the marathon band allows up to 1 km over.
 */

/** Race distances the athlete can name. The tool takes the id, so the model never has to recall 42.195. */
export const DISTANCE_EVENTS = [
  { id: '5k', km: 5 },
  { id: '10k', km: 10 },
  { id: '15k', km: 15 },
  { id: '10_miles', km: 16.0934 },
  { id: 'half_marathon', km: 21.0975 },
  { id: 'marathon', km: 42.195 },
  { id: '50k', km: 50 },
] as const

export type DistanceEventId = (typeof DISTANCE_EVENTS)[number]['id']

export const DISTANCE_EVENT_IDS: string[] = DISTANCE_EVENTS.map((e) => e.id)

export function eventDistanceKm(id: unknown): number | null {
  return DISTANCE_EVENTS.find((e) => e.id === id)?.km ?? null
}

interface Band {
  /** The band applies to asked values up to and including this one. */
  upTo: number
  match: number
  fit: number
}

/** Distance margins in km, by the distance asked (km). */
export const DISTANCE_BANDS_KM: Band[] = [
  { upTo: 3, match: 0.1, fit: 0.3 },
  { upTo: 7, match: 0.15, fit: 0.4 }, // 5 km: match 4.85 to 5.15, fit 4.6 to 5.4
  { upTo: 12, match: 0.25, fit: 0.7 }, // 10 km: match 9.75 to 10.25, fit 9.3 to 10.7
  { upTo: 25, match: 0.4, fit: 1.2 }, // half marathon: match 20.7 to 21.5, fit 19.9 to 22.3
  { upTo: 35, match: 0.7, fit: 2 },
  { upTo: 60, match: 1, fit: 3 }, // marathon: match 41.2 to 43.2, fit 39.2 to 45.2
  { upTo: Infinity, match: 2, fit: 6 },
]

/** Duration margins in minutes, by the duration asked (minutes). */
export const DURATION_BANDS_MIN: Band[] = [
  { upTo: 20, match: 1, fit: 3 },
  { upTo: 45, match: 2, fit: 5 }, // 45 min: match 43 to 47, fit 40 to 50
  { upTo: 90, match: 3, fit: 10 },
  { upTo: 180, match: 5, fit: 15 },
  { upTo: Infinity, match: 8, fit: 25 },
]

function band(bands: Band[], value: number): Band {
  return bands.find((b) => value <= b.upTo) ?? bands[bands.length - 1]
}

/** Margins in metres around a distance asked in metres. */
export function distanceMarginsM(askedM: number): { match: number; fit: number } {
  const b = band(DISTANCE_BANDS_KM, askedM / 1000)
  return { match: b.match * 1000, fit: b.fit * 1000 }
}

/** Margins in seconds around a duration asked in seconds. */
export function durationMarginsS(askedS: number): { match: number; fit: number } {
  const b = band(DURATION_BANDS_MIN, askedS / 60)
  return { match: b.match * 60, fit: b.fit * 60 }
}
