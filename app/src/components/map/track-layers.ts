import type * as maplibregl from 'maplibre-gl'
import { ROUTE_CASING_WIDTH, ROUTE_LINE_WIDTH } from '../routes/route-geo'

export interface TrackStyle {
  /** Line color. */
  color: string
}

/** Add (or update) a casing + line layer pair for a GeoJSON line source. Layer ids: `${id}-casing`, `${id}-line`. */
export function setTrackSource(
  map: maplibregl.Map,
  id: string,
  data: GeoJSON.Feature<GeoJSON.LineString>,
  style: TrackStyle
): void {
  const existing = map.getSource(id) as maplibregl.GeoJSONSource | undefined
  if (existing) {
    existing.setData(data)
    return
  }
  map.addSource(id, { type: 'geojson', data })
  const layout = { 'line-join': 'round', 'line-cap': 'round' } as const
  map.addLayer({
    id: `${id}-casing`,
    type: 'line',
    source: id,
    layout,
    paint: { 'line-color': '#ffffff', 'line-width': ROUTE_CASING_WIDTH, 'line-opacity': 0.9 },
  })
  map.addLayer({
    id: `${id}-line`,
    type: 'line',
    source: id,
    layout,
    paint: { 'line-color': style.color, 'line-width': ROUTE_LINE_WIDTH },
  })
}

/** White right-pointing chevron with a dark outline, so it reads on the line. */
export function createArrowImage(outline: string): ImageData | null {
  const size = 32
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(11, 7)
  ctx.lineTo(21, 16)
  ctx.lineTo(11, 25)
  ctx.strokeStyle = outline
  ctx.lineWidth = 8
  ctx.stroke()
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 5
  ctx.stroke()
  return ctx.getImageData(0, 0, size, size)
}
