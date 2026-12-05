'use client'

import { memo, type ReactNode } from 'react'
import { useT } from '@/lib/i18n/client'
import { getTrackGeometry, type Position, type SvgProjection } from './svg-projection'

export interface SvgTrackFallbackProps {
  /** Track, lng-first ([lng, lat][]). */
  line: ReadonlyArray<Position>
  /** Track color (activity: orange, planned route: red). */
  color: string
  /** Accessible name of the figure. */
  ariaLabel: string
  /** Container classes. Defaults to the inline card size. */
  className?: string
  /**
   * Extra SVG drawn above the track, in viewBox coordinates. Playback adds a
   * moving dot and a progressive trail here, using `project` (lng-first).
   */
  children?: (ctx: { project: SvgProjection['project']; unit: number }) => ReactNode
}

const START_COLOR = '#22c55e'
const END_COLOR = '#ef4444'

/**
 * Basemap-free track drawing, used when WebGL2 is unavailable or MapLibre
 * fails to initialise (AGENTS.md #80). Shared by the activity and route maps.
 * No tiles: just the track scaled to its bounds, start and end markers and a
 * short localized note.
 */
export function SvgTrackFallback({
  line,
  color,
  ariaLabel,
  className = 'h-[320px] w-full rounded-lg overflow-hidden',
  children,
}: SvgTrackFallbackProps) {
  const t = useT()
  const { projection, points, start, end, unit } = getTrackGeometry(line)
  const { width, height, project } = projection
  return (
    <div
      className={`relative bg-[var(--muted)] ${className}`}
      data-testid="svg-track-fallback"
      role="img"
      aria-label={ariaLabel}
    >
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        className="h-full w-full"
        aria-hidden="true"
      >
        <StaticTrack points={points} start={start} end={end} unit={unit} color={color} />
        {children?.({ project, unit })}
      </svg>
      <p
        data-testid="svg-track-note"
        className="pointer-events-none absolute bottom-1 left-2 rounded bg-black/55 px-1.5 py-0.5 text-[11px] text-white"
      >
        {t('map.basemapUnavailable')}
      </p>
    </div>
  )
}

/** Track line and endpoint markers. Memoized: only re-renders when the track or color changes, not per playback frame. */
const StaticTrack = memo(function StaticTrack({
  points,
  start,
  end,
  unit,
  color,
}: {
  points: string
  start: [number, number] | null
  end: [number, number] | null
  unit: number
  color: string
}) {
  return (
    <>
      {points && (
        <>
          <polyline
            points={points}
            fill="none"
            stroke="#ffffff"
            strokeOpacity={0.9}
            strokeWidth={7}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            data-testid="svg-track-line"
            points={points}
            fill="none"
            stroke={color}
            strokeWidth={4}
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </>
      )}
      {start && (
        <circle
          data-testid="svg-track-start"
          cx={start[0]}
          cy={start[1]}
          r={unit * 1.2}
          fill={START_COLOR}
          stroke="#ffffff"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      )}
      {end && (
        <circle
          data-testid="svg-track-end"
          cx={end[0]}
          cy={end[1]}
          r={unit * 1.2}
          fill={END_COLOR}
          stroke="#ffffff"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </>
  )
})
