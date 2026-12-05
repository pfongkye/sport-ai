/**
 * Pure projection of a lng-first track onto an SVG viewBox, for the no-basemap
 * fallback. x is scaled by cos(mean latitude) so the shape is not stretched
 * (a degree of longitude is shorter than a degree of latitude away from the
 * equator). Playback (a moving dot, a progressive trail) reuses `project`.
 */

export type Position = readonly [number, number] | readonly number[]

/** Longest side of the viewBox content area, in viewBox units. */
export const SVG_VIEW_SIZE = 1000
/** Padding around the track, in viewBox units. */
export const SVG_PADDING = 60

export interface SvgProjection {
  /** viewBox width and height (the longer side of the padded track is SVG_VIEW_SIZE + 2 * padding). */
  width: number
  height: number
  /** Project a [lng, lat] to [x, y] in viewBox units. */
  project: (lng: number, lat: number) => [number, number]
}

/**
 * Build a projection fitting `line` ([lng, lat][]). Handles an empty line,
 * a single point and zero width or height (the content is centered).
 */
export function createSvgProjection(
  line: ReadonlyArray<Position>,
  padding: number = SVG_PADDING,
  size: number = SVG_VIEW_SIZE
): SvgProjection {
  const pts = line.filter((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]))
  if (!pts.length) {
    return { width: 2 * padding + size, height: 2 * padding + size, project: () => [padding + size / 2, padding + size / 2] }
  }
  let minLng = Infinity
  let maxLng = -Infinity
  let minLat = Infinity
  let maxLat = -Infinity
  let sumLat = 0
  for (const [lng, lat] of pts) {
    if (lng < minLng) minLng = lng
    if (lng > maxLng) maxLng = lng
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
    sumLat += lat
  }
  const xScale = Math.cos(((sumLat / pts.length) * Math.PI) / 180)
  const spanX = (maxLng - minLng) * xScale
  const spanY = maxLat - minLat
  const longest = Math.max(spanX, spanY)
  // Degenerate (one point): no scale; the point sits at the center of a square.
  const scale = longest > 0 ? size / longest : 1
  const contentW = longest > 0 ? spanX * scale : 0
  const contentH = longest > 0 ? spanY * scale : 0
  const width = contentW + 2 * padding
  const height = contentH + 2 * padding
  return {
    width: longest > 0 ? width : 2 * padding + size,
    height: longest > 0 ? height : 2 * padding + size,
    project: (lng, lat) =>
      longest > 0
        ? [padding + (lng - minLng) * xScale * scale, padding + (maxLat - lat) * scale]
        : [padding + size / 2, padding + size / 2],
  }
}

/** SVG `points` attribute value for a polyline of the projected line. */
export function toSvgPoints(line: ReadonlyArray<Position>, projection: SvgProjection): string {
  return line
    .map(([lng, lat]) => projection.project(lng, lat))
    .map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ')
}

export interface TrackGeometry {
  projection: SvgProjection
  /** `points` attribute for the whole track. */
  points: string
  /** Projected first point, or null for an empty line. */
  start: [number, number] | null
  /** Projected last point, or null for a line shorter than 2 points. */
  end: [number, number] | null
  /** Marker radius unit in viewBox units, proportional to the track's long side. */
  unit: number
}

const geometryCache = new WeakMap<ReadonlyArray<Position>, TrackGeometry>()

/**
 * Projection, polyline string and endpoints for `line`, computed once per line
 * (by array identity). Playback re-renders every animation frame; this keeps
 * the whole-track projection out of that path.
 */
export function getTrackGeometry(line: ReadonlyArray<Position>): TrackGeometry {
  const cached = geometryCache.get(line)
  if (cached) return cached
  const projection = createSvgProjection(line)
  const first = line[0]
  const last = line[line.length - 1]
  const geometry: TrackGeometry = {
    projection,
    points: line.length > 1 ? toSvgPoints(line, projection) : '',
    start: first ? projection.project(first[0], first[1]) : null,
    end: last && line.length > 1 ? projection.project(last[0], last[1]) : null,
    unit: Math.max(projection.width, projection.height) / 100,
  }
  geometryCache.set(line, geometry)
  return geometry
}
