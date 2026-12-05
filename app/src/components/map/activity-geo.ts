/**
 * Activity streams store points lat-first ([lat, lng]); the map pipeline is
 * lng-first (GeoJSON). Convert once at the boundary with these helpers.
 */

export type LngLat = [number, number]

/** [lat, lng][] to [lng, lat][], dropping non-finite or out-of-range points. */
export function toLngLatLine(latLngPath: ReadonlyArray<readonly number[]>): LngLat[] {
  const out: LngLat[] = []
  for (const p of latLngPath) {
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
      out.push([lng, lat])
    }
  }
  return out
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
