'use client'

import { useEffect, useMemo, useRef } from 'react'
import type * as maplibregl from 'maplibre-gl'
import { useT } from '@/lib/i18n/client'
import { fitMapToBounds, useBaseMap, whenMapReady } from '../map/base-map'
import { lineBounds, toLngLatLine } from '../map/activity-geo'
import { SvgTrackFallback } from '../map/svg-track-fallback'
import { setTrackSource } from '../map/track-layers'
import { PlaybackSvgOverlay } from '../map/playback-svg-overlay'
import { usePlaybackLayer, type PlaybackOverlay } from '../map/use-playback-layer'

interface ActivityMapProps {
  /** Array of [lat, lng] points (activity stream order). Converted to lng-first once, here. */
  path: [number, number][]
  /** Optional playback overlay (lng-first): moving dot and progressive trail. Same on the SVG fallback. */
  playback?: PlaybackOverlay | null
  /** True while the map fills the screen: larger fit padding to clear the overlay chrome. */
  fullscreen?: boolean
  /** Increment to refit the track (the "fit route" button). */
  fitSignal?: number
  /** Container classes. The default is the inline card size. */
  className?: string
}

const SOURCE_ID = 'activity'
const ENDPOINTS_ID = 'activity-endpoints'
/** Activity line color: orange, distinct from the red planned-route styling. */
export const ACTIVITY_COLOR = '#f97316'
const START_COLOR = '#22c55e'
const END_COLOR = '#ef4444'

/**
 * Activity track on the shared MapLibre base, or the shared SVG fallback when
 * WebGL2 is unavailable. Loaded via `next/dynamic` with `ssr: false`.
 */
export default function ActivityMap({
  path,
  playback = null,
  fullscreen = false,
  fitSignal = 0,
  className = 'h-[320px] w-full rounded-lg overflow-hidden',
}: ActivityMapProps) {
  const t = useT()
  const fitRef = useRef<(() => void) | null>(null)
  const fullscreenRef = useRef(fullscreen)
  const line = useMemo(() => toLngLatLine(path), [path])
  const { containerRef, map, unavailable } = useBaseMap({ onOrientationChange: () => fitRef.current?.() })

  useEffect(() => {
    if (!map || !line.length) return
    const bounds = lineBounds(line)!
    const apply = () => {
      if (line.length > 1) {
        setTrackSource(
          map,
          SOURCE_ID,
          { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } },
          { color: ACTIVITY_COLOR }
        )
      }
      const endpoints: GeoJSON.FeatureCollection<GeoJSON.Point> = {
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', properties: { color: START_COLOR }, geometry: { type: 'Point', coordinates: line[0] } },
          ...(line.length > 1
            ? [{ type: 'Feature' as const, properties: { color: END_COLOR }, geometry: { type: 'Point' as const, coordinates: line[line.length - 1] } }]
            : []),
        ],
      }
      const src = map.getSource(ENDPOINTS_ID) as maplibregl.GeoJSONSource | undefined
      if (src) {
        src.setData(endpoints)
      } else {
        map.addSource(ENDPOINTS_ID, { type: 'geojson', data: endpoints })
        map.addLayer({
          id: ENDPOINTS_ID,
          type: 'circle',
          source: ENDPOINTS_ID,
          paint: {
            'circle-radius': 6,
            'circle-color': ['get', 'color'],
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 2,
          },
        })
      }
      fitRef.current = () => fitMapToBounds(map, bounds, fullscreenRef.current)
      fitRef.current()
    }
    const cancelReady = whenMapReady(map, apply)
    return () => {
      cancelReady()
      fitRef.current = null
    }
  }, [map, line])

  // Entering/leaving fullscreen changes the container size: resize + refit.
  // The "fit route" button bumps fitSignal to do the same.
  useEffect(() => {
    fullscreenRef.current = fullscreen
    fitRef.current?.()
  }, [fullscreen, fitSignal])

  usePlaybackLayer(map, playback)

  if (!line.length) return null
  const ariaLabel = t('map.activityAria')
  if (unavailable) {
    return (
      <SvgTrackFallback
        line={line}
        color={ACTIVITY_COLOR}
        ariaLabel={ariaLabel}
        className={fullscreen ? `${className} px-2 pt-20 pb-52 short-landscape:pt-4 short-landscape:pb-44` : className}
      >
        {playback ? ({ project, unit }) => <PlaybackSvgOverlay playback={playback} project={project} unit={unit} /> : undefined}
      </SvgTrackFallback>
    )
  }
  return (
    <div ref={containerRef} className={className} role="img" aria-label={ariaLabel} />
  )
}
