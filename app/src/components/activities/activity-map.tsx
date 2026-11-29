'use client'

import { useEffect, useMemo } from 'react'
import type * as maplibregl from 'maplibre-gl'
import { useT } from '@/lib/i18n/client'
import { fitMapToBounds, useBaseMap, whenMapReady } from '../map/base-map'
import { lineBounds, toLngLatLine } from '../map/activity-geo'
import { SvgTrackFallback } from '../map/svg-track-fallback'
import { setTrackSource } from '../map/track-layers'
import { usePlaybackLayer, PLAYBACK_COLOR, type PlaybackOverlay } from '../map/use-playback-layer'

interface ActivityMapProps {
  /** Array of [lat, lng] points (activity stream order). Converted to lng-first once, here. */
  path: [number, number][]
  /** Optional playback overlay (lng-first): moving dot and progressive trail. Same on the SVG fallback. */
  playback?: PlaybackOverlay | null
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
export default function ActivityMap({ path, playback = null }: ActivityMapProps) {
  const t = useT()
  const line = useMemo(() => toLngLatLine(path), [path])
  const { containerRef, map, unavailable } = useBaseMap()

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
      fitMapToBounds(map, bounds)
    }
    return whenMapReady(map, apply)
  }, [map, line])

  usePlaybackLayer(map, playback)

  if (!line.length) return null
  const ariaLabel = t('map.activityAria')
  if (unavailable) {
    return (
      <SvgTrackFallback line={line} color={ACTIVITY_COLOR} ariaLabel={ariaLabel}>
        {playback
          ? ({ project, unit }) => {
              const [x, y] = project(playback.position[0], playback.position[1])
              return (
                <>
                  {playback.trail && (
                    <polyline
                      data-testid="svg-playback-trail"
                      points={playback.trail.map((c) => project(c[0], c[1]).join(',')).join(' ')}
                      fill="none"
                      stroke={PLAYBACK_COLOR}
                      strokeWidth={5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                  <circle
                    data-testid="svg-playback-dot"
                    cx={x}
                    cy={y}
                    r={unit * 1.6}
                    fill={PLAYBACK_COLOR}
                    stroke="#ffffff"
                    strokeWidth={3}
                    vectorEffect="non-scaling-stroke"
                  />
                </>
              )
            }
          : undefined}
      </SvgTrackFallback>
    )
  }
  return (
    <div
      ref={containerRef}
      className="h-[320px] w-full rounded-lg overflow-hidden"
      role="img"
      aria-label={ariaLabel}
    />
  )
}
