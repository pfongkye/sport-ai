/**
 * Activity streams store points lat-first ([lat, lng]); the map pipeline is
 * lng-first (GeoJSON). Convert once at the boundary with these helpers.
 */

export type LngLat = [number, number]

function validLngLat(p: readonly number[] | undefined): LngLat | null {
  const lat = p?.[0]
  const lng = p?.[1]
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  ) {
    return [lng, lat]
  }
  return null
}

/** [lat, lng][] to [lng, lat][], dropping non-finite or out-of-range points. */
export function toLngLatLine(latLngPath: ReadonlyArray<readonly number[]>): LngLat[] {
  const out: LngLat[] = []
  for (const p of latLngPath) {
    const c = validLngLat(p)
    if (c) out.push(c)
  }
  return out
}

/**
 * Activity latlng stream ({ t seconds, v: [lat, lng] }) to a lng-first line and
 * its raw times, dropping the same invalid points as `toLngLatLine` (plus points
 * with a non-finite t) so indices of `line` and `times` stay aligned.
 */
export function toTimedLngLatLine(
  points: ReadonlyArray<{ t: number; v: readonly number[] }>
): { line: LngLat[]; times: number[] } {
  const line: LngLat[] = []
  const times: number[] = []
  for (const p of points) {
    const c = validLngLat(p?.v)
    if (c && typeof p.t === 'number' && Number.isFinite(p.t)) {
      line.push(c)
      times.push(p.t)
    }
  }
  return { line, times }
}

/** [minLng, minLat, maxLng, maxLat] of a non-empty lng-first line, or null when empty. */
export function lineBounds(line: ReadonlyArray<readonly number[]>): [number, number, number, number] | null {
  if (!line.length) return null
  let minLng = Infinity
  let minLat = Infinity
  let maxLng = -Infinity
  let maxLat = -Infinity
  for (const [lng, lat] of line) {
    if (lng < minLng) minLng = lng
    if (lng > maxLng) maxLng = lng
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
  }
  return [minLng, minLat, maxLng, maxLat]
}
