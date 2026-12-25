/**
 * Distance, duration and pace of a planned session, as the edit form needs them. Pure functions,
 * safe for the client. Distance is in metres, duration in seconds, pace in seconds per km.
 */

export const MAX_TARGET_DISTANCE_M = 250_000
export const MAX_TARGET_DURATION_S = 86_400

/** Pace in whole seconds per km, or null when either target is missing. */
export function paceFromTargets(distanceM: number | null, durationS: number | null): number | null {
  if (!distanceM || !durationS || distanceM <= 0 || durationS <= 0) return null
  return Math.round(durationS / (distanceM / 1000))
}

/** Time to cover `distanceM` at `paceSPerKm`, in whole seconds (at least 1). */
export function durationAtPace(distanceM: number, paceSPerKm: number): number {
  return Math.max(1, Math.round((distanceM / 1000) * paceSPerKm))
}

/** Distance covered in `durationS` at `paceSPerKm`, rounded to 10 m (the precision of two decimals in km). */
export function distanceAtPace(durationS: number, paceSPerKm: number): number {
  return Math.max(10, Math.round(((durationS / paceSPerKm) * 1000) / 10) * 10)
}

export type Parsed<T> = { value: T } | { error: true }

/**
 * Kilometres typed by the athlete ("14", "14.5", "14,5") to metres. Blank gives null (no target).
 * Refuses zero, negatives, text and anything above the 250 km limit of the API.
 */
export function parseKm(text: string): Parsed<number | null> {
  const raw = text.trim().replace(',', '.')
  if (raw === '') return { value: null }
  if (!/^\d+(\.\d{1,3})?$/.test(raw)) return { error: true }
  const metres = Math.round(Number(raw) * 1000)
  if (!(metres > 0) || metres > MAX_TARGET_DISTANCE_M) return { error: true }
  return { value: metres }
}

/** Metres to the text of the distance field: "14", "14.5", "5.25" (no trailing zeros). */
export function kmText(metres: number): string {
  return String(Math.round((metres / 1000) * 100) / 100)
}

export interface HmsText {
  h: string
  m: string
  s: string
}

export function splitHms(totalS: number | null): HmsText {
  if (!totalS || totalS <= 0) return { h: '', m: '', s: '' }
  return {
    h: totalS >= 3600 ? String(Math.floor(totalS / 3600)) : '',
    m: String(Math.floor((totalS % 3600) / 60)),
    s: String(totalS % 60),
  }
}

/**
 * Hours, minutes and seconds typed in three fields to seconds. All blank gives null (no target).
 * Minutes and seconds must be 0 to 59, the total at least 1 s and under 24 h.
 */
export function parseHms({ h, m, s }: HmsText): Parsed<number | null> {
  if (h.trim() === '' && m.trim() === '' && s.trim() === '') return { value: null }
  const part = (v: string, max: number): number | null => {
    const t = v.trim()
    if (t === '') return 0
    if (!/^\d{1,2}$/.test(t)) return null
    const n = Number(t)
    return n <= max ? n : null
  }
  const hh = part(h, 23)
  const mm = part(m, 59)
  const ss = part(s, 59)
  if (hh === null || mm === null || ss === null) return { error: true }
  const total = hh * 3600 + mm * 60 + ss
  if (total < 1 || total >= MAX_TARGET_DURATION_S) return { error: true }
  return { value: total }
}
