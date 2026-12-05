'use client'

import { useEffect, useRef } from 'react'
import type * as maplibregl from 'maplibre-gl'
import { whenMapReady } from './base-map'
import type { LngLat } from './playback-geo'

export interface PlaybackOverlay {
  /** Current marker position (lng-first), updated every frame. */
  position: LngLat
  /** Trail so far (lng-first), refreshed at ~10 Hz; null = dot only. */
  trail: LngLat[] | null
}

const TRAIL_ID = 'playback-trail'
const DOT_ID = 'playback-dot'
export const PLAYBACK_COLOR = '#2563eb'

function setData(map: maplibregl.Map, id: string, data: GeoJSON.Feature) {
  ;(map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data)
}

const dotFeature = (c: LngLat): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })
const trailFeature = (coordinates: LngLat[]): GeoJSON.Feature => ({
  type: 'Feature',
  properties: {},
  geometry: { type: 'LineString', coordinates },
})
const emptyLine: GeoJSON.Feature = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } }

/**
 * Moving dot and progressive trail on the shared MapLibre base. The dot is a
 * one-feature circle layer (cheap setData per frame); the trail is only
 * rewritten when `overlay.trail` changes, which usePlayback throttles to ~10 Hz.
 * No camera follow. Pass null when playback is not offered.
 */
export function usePlaybackLayer(map: maplibregl.Map | null, overlay: PlaybackOverlay | null): void {
  const enabled = overlay !== null
  // Latest overlay, so layers created late (style still loading) start with current data.
  const latest = useRef(overlay)
  useEffect(() => {
    latest.current = overlay
  })

  // Create the sources and layers once, above the activity layers.
  useEffect(() => {
    if (!map || !enabled) return
    return whenMapReady(map, () => {
      if (map.getSource(TRAIL_ID)) return
      const o = latest.current
      map.addSource(TRAIL_ID, { type: 'geojson', data: o?.trail ? trailFeature(o.trail) : emptyLine })
      map.addSource(DOT_ID, { type: 'geojson', data: dotFeature(o?.position ?? [0, 0]) })
      map.addLayer({
        id: TRAIL_ID,
        type: 'line',
        source: TRAIL_ID,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': PLAYBACK_COLOR, 'line-width': 5 },
      })
      map.addLayer({
        id: DOT_ID,
        type: 'circle',
        source: DOT_ID,
        paint: { 'circle-radius': 8, 'circle-color': PLAYBACK_COLOR, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
      })
    })
  }, [map, enabled])

  // Updates write straight to the sources. They must not wait for isStyleLoaded():
  // a GeoJSON source with a pending setData reports the style as not loaded.
  const position = overlay?.position ?? null
  const trail = overlay?.trail ?? null
  useEffect(() => {
    if (map && position) setData(map, DOT_ID, dotFeature(position))
  }, [map, position])
  useEffect(() => {
    if (map && enabled) setData(map, TRAIL_ID, trail ? trailFeature(trail) : emptyLine)
  }, [map, enabled, trail])
}
