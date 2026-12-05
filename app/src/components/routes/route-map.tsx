'use client'

import { useEffect, useMemo, useRef } from 'react'
import * as maplibregl from 'maplibre-gl'
import {
  kmPointsAlongLine,
  kmStepForZoom,
  routeBounds,
  toRouteFeature,
  type RouteLine,
} from './route-geo'
import { useT } from '@/lib/i18n/client'
import { fitMapToBounds, useBaseMap, whenMapReady } from '../map/base-map'
import { SvgTrackFallback } from '../map/svg-track-fallback'
import { createArrowImage, setTrackSource } from '../map/track-layers'
import { PlaybackSvgOverlay } from '../map/playback-svg-overlay'
import { usePlaybackLayer, type PlaybackOverlay } from '../map/use-playback-layer'

interface RouteMapProps {
  /** GeoJSON LineString, lng-first ([lng,lat] or [lng,lat,ele]). */
  geometry: RouteLine
  /** [minLng, minLat, maxLng, maxLat]. */
  bbox: [number, number, number, number]
  /** True while the map fills the screen: larger fit padding to clear the overlay chrome. */
  fullscreen?: boolean
  /** Increment to refit the route (used by the "fit route" button). */
  fitSignal?: number
  /** Container classes. The default is the inline card size. */
  className?: string
  /** Optional playback overlay (lng-first): moving dot and progressive trail. Same on the SVG fallback. */
  playback?: PlaybackOverlay | null
}

const SOURCE_ID = 'route'
const ARROW_IMAGE_ID = 'route-arrow'

/** Decorative, non-interactive km badge. Wrapper is the MapLibre marker element. */
function createKmElement(km: number): HTMLDivElement {
  const el = document.createElement('div')
  el.setAttribute('aria-hidden', 'true')
  el.style.pointerEvents = 'none'
  const badge = document.createElement('span')
  badge.textContent = String(km)
  badge.style.cssText =
    'display:flex;align-items:center;justify-content:center;min-width:22px;height:22px;padding:0 4px;' +
    'box-sizing:border-box;border-radius:9999px;background:#fff;color:#be123c;border:2px solid #e11d48;' +
    'font:700 11px/1 system-ui,sans-serif;box-shadow:0 1px 3px rgba(0,0,0,.35);pointer-events:none'
  el.appendChild(badge)
  return el
}

/**
 * Renders a suggested route line on a keyless OSM raster basemap (shared
 * MapLibre base), or as a basemap-free SVG track when WebGL2 is unavailable.
 * Loaded via `next/dynamic` with `ssr: false` by callers (it touches window / WebGL).
 * The container has an explicit bounded height or MapLibre renders 0px.
 * The map is created once; later route changes replace the source data.
 */
export default function RouteMap({
  geometry,
  bbox,
  fullscreen = false,
  fitSignal = 0,
  className = 'h-[320px] w-full rounded-lg overflow-hidden',
  playback = null,
}: RouteMapProps) {
  const t = useT()
  const markerRef = useRef<maplibregl.Marker | null>(null)
  const fitRef = useRef<(() => void) | null>(null)
  const fullscreenRef = useRef(fullscreen)
  const kmMarkersRef = useRef<{ km: number; marker: maplibregl.Marker; el: HTMLElement }[]>([])
  const { containerRef, map, unavailable } = useBaseMap({ onOrientationChange: () => fitRef.current?.() })

  useEffect(() => {
    const feature = toRouteFeature(geometry)
    if (!map || !feature) return

    const apply = () => {
      const isNew = !map.getSource(SOURCE_ID)
      setTrackSource(map, SOURCE_ID, feature, { color: '#e11d48' })
      if (isNew) {
        // Direction chevrons repeated along the line (icon-only: the style has no glyphs).
        if (!map.hasImage(ARROW_IMAGE_ID)) {
          const img = createArrowImage('rgba(136, 19, 55, 0.6)')
          if (img) map.addImage(ARROW_IMAGE_ID, img)
        }
        if (map.hasImage(ARROW_IMAGE_ID)) {
          map.addLayer({
            id: 'route-arrows',
            type: 'symbol',
            source: SOURCE_ID,
            minzoom: 11,
            layout: {
              'symbol-placement': 'line',
              'symbol-spacing': 90,
              'icon-image': ARROW_IMAGE_ID,
              'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 14, 0.55, 18, 0.8],
              'icon-rotation-alignment': 'map',
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
          })
        }
      }
      markerRef.current?.remove()
      const [lng, lat] = feature.geometry.coordinates[0]
      markerRef.current = new maplibregl.Marker({ color: '#16a34a' }).setLngLat([lng, lat]).addTo(map)
      // Replace (never stack) km markers for the new route.
      kmMarkersRef.current.forEach((k) => k.marker.remove())
      kmMarkersRef.current = kmPointsAlongLine(feature.geometry.coordinates).map((p) => {
        const el = createKmElement(p.km)
        const marker = new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map)
        return { km: p.km, marker, el }
      })
      fitRef.current = () => fitMapToBounds(map, routeBounds(feature, bbox), fullscreenRef.current)
      fitRef.current()
      updateKmVisibility()
    }

    // Declutter: show every km when zoomed in, every 5th / 10th when out.
    const updateKmVisibility = () => {
      const step = kmStepForZoom(map.getZoom())
      kmMarkersRef.current.forEach(({ km, el }) => {
        el.style.display = km % step === 0 ? '' : 'none'
      })
    }
    map.on('zoom', updateKmVisibility)

    const cancelReady = whenMapReady(map, apply)
    return () => {
      cancelReady()
      map.off('zoom', updateKmVisibility)
      fitRef.current = null
      markerRef.current?.remove()
      markerRef.current = null
      kmMarkersRef.current.forEach((k) => k.marker.remove())
      kmMarkersRef.current = []
    }
  }, [map, geometry, bbox])
  // Entering/leaving fullscreen changes the container size: resize + refit.
  // The "fit route" button bumps fitSignal to do the same.
  useEffect(() => {
    fullscreenRef.current = fullscreen
    fitRef.current?.()
  }, [fullscreen, fitSignal])

  // Stable identity across playback frames so the SVG fallback keeps its cached projection.
  const fallbackLine = useMemo(() => toRouteFeature(geometry)?.geometry.coordinates ?? [], [geometry])

  usePlaybackLayer(map, playback)

  if (unavailable) {
    return (
      <SvgTrackFallback
        line={fallbackLine}
        color="#e11d48"
        ariaLabel={t('routes.mapAria')}
        className={fullscreen ? `${className} px-2 pt-20 pb-52 short-landscape:pb-36` : className}
      >
        {playback
          ? ({ project, unit }) => <PlaybackSvgOverlay playback={playback} project={project} unit={unit} />
          : undefined}
      </SvgTrackFallback>
    )
  }

  return <div ref={containerRef} className={className} role="img" aria-label={t('routes.mapAria')} />
}
