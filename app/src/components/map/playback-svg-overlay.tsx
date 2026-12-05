import type { SvgProjection } from './svg-projection'
import { PLAYBACK_COLOR, type PlaybackOverlay } from './use-playback-layer'

/**
 * Moving dot and progressive trail for the SVG fallback. Rendered inside
 * SvgTrackFallback's children render prop, so activities and routes share it.
 */
export function PlaybackSvgOverlay({
  playback,
  project,
  unit,
}: {
  playback: PlaybackOverlay
  project: SvgProjection['project']
  unit: number
}) {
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
