'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import * as maplibregl from 'maplibre-gl'
import { fitPaddingFor, orientationOf, SHORT_LANDSCAPE_QUERY } from '../routes/map-overlay'
import { MAP_MAX_ZOOM, OSM_RASTER_STYLE } from '../routes/route-map-style'
import { hasWebGL } from './webgl'
import 'maplibre-gl/dist/maplibre-gl.css'

// Bundlers rewrite import.meta.url inside maplibre-gl, so its default worker URL
// resolves to '' and GeoJSON sources never load (AGENTS.md #39). Point it at the
// same-origin copy made by scripts/copy-maplibre-worker.mjs.
maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs')

export interface BaseMapOptions {
  /** Called when the container flips portrait <-> landscape (refit the track). */
  onOrientationChange?: () => void
}

export interface BaseMap {
  containerRef: RefObject<HTMLDivElement | null>
  /** The map once created; null before mount or when unavailable. */
  map: maplibregl.Map | null
  /** True when WebGL2 is missing or the map failed to initialise: render SvgTrackFallback. */
  unavailable: boolean
}

/**
 * Shared MapLibre setup for the activity and route maps: keyless OSM raster
 * basemap, compact attribution, zoom buttons, rotation disabled, and a
 * ResizeObserver that resizes the canvas (and reports orientation flips).
 * Attach `containerRef` to a div with an explicit height. The caller adds its
 * own sources and layers, lng-first, once `map` is non-null (wait for the
 * style with `map.once('load', ...)` when `!map.isStyleLoaded()`).
 */
export function useBaseMap({ onOrientationChange }: BaseMapOptions = {}): BaseMap {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [map, setMap] = useState<maplibregl.Map | null>(null)
  // Callers load this module with ssr:false, so `document` exists here.
  const [unavailable, setUnavailable] = useState(() => !hasWebGL())
  const orientationRef = useRef(onOrientationChange)
  useEffect(() => {
    orientationRef.current = onOrientationChange
  })

  useEffect(() => {
    if (unavailable) return
    const container = containerRef.current
    if (!container) return
    let created: maplibregl.Map
    try {
      created = new maplibregl.Map({
        container,
        style: OSM_RASTER_STYLE,
        maxZoom: MAP_MAX_ZOOM,
        center: [0, 0],
        zoom: 1,
        attributionControl: { compact: true },
        // Touch-friendly: pan/zoom enabled; rotation off to avoid accidental rotation on mobile.
        pitchWithRotate: false,
        dragRotate: false,
      })
    } catch (err) {
      console.error('Map init failed, using SVG fallback', err)
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUnavailable(true)
      return
    }
    created.touchZoomRotate.disableRotation()
    created.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    // Any container resize resizes the canvas; a portrait<->landscape flip also
    // refits (not every resize, so a user's pan/zoom survives URL-bar jitter).
    let lastOrientation = orientationOf(container.clientWidth, container.clientHeight)
    const resize = new ResizeObserver((entries) => {
      created.resize()
      const { width, height } = entries[0].contentRect
      if (width === 0 || height === 0) return
      const next = orientationOf(width, height)
      if (next !== lastOrientation) {
        lastOrientation = next
        orientationRef.current?.()
      }
    })
    resize.observe(container)
    setMap(created)
    return () => {
      resize.disconnect()
      created.remove()
      setMap(null)
    }
  }, [unavailable])

  return { containerRef, map, unavailable }
}

/** Fit `bounds` ([minLng, minLat, maxLng, maxLat]) with the shared padding rules. */
export function fitMapToBounds(
  map: maplibregl.Map,
  bounds: [number, number, number, number],
  fullscreen = false
): void {
  map.resize()
  map.fitBounds(bounds, {
    padding: fitPaddingFor(fullscreen, window.matchMedia(SHORT_LANDSCAPE_QUERY).matches),
    animate: false,
    maxZoom: 17,
  })
}

/** Run `fn` now if the style is loaded, otherwise on `load`. Returns a cancel function. */
export function whenMapReady(map: maplibregl.Map, fn: () => void): () => void {
  if (map.isStyleLoaded()) {
    fn()
    return () => {}
  }
  map.once('load', fn)
  return () => {
    map.off('load', fn)
  }
}
