'use client'

import type { ReactNode } from 'react'
import { useT } from '@/lib/i18n/client'
import { createSvgProjection, toSvgPoints, type Position, type SvgProjection } from './svg-projection'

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
  const projection = createSvgProjection(line)
  const { width, height, project } = projection
  const first = line[0]
  const last = line[line.length - 1]
  // Marker radius in viewBox units, proportional to the track's long side.
  const unit = Math.max(width, height) / 100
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
        {line.length > 1 && (
          <>
            <polyline
              points={toSvgPoints(line, projection)}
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
              points={toSvgPoints(line, projection)}
              fill="none"
              stroke={color}
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </>
        )}
        {first && (
          <circle
            data-testid="svg-track-start"
            cx={project(first[0], first[1])[0]}
            cy={project(first[0], first[1])[1]}
            r={unit * 1.2}
            fill={START_COLOR}
            stroke="#ffffff"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {last && line.length > 1 && (
          <circle
            data-testid="svg-track-end"
            cx={project(last[0], last[1])[0]}
            cy={project(last[0], last[1])[1]}
            r={unit * 1.2}
            fill={END_COLOR}
            stroke="#ffffff"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        )}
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
