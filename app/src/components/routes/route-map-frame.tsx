'use client'
import dynamic from 'next/dynamic'
import { useEffect, useMemo, useState } from 'react'
import { useLocale, useT } from '@/lib/i18n/client'
import { formatDistance } from '@/lib/utils'
import { RouteSummary, type RouteSummaryProps } from './route-summary'
import { PlaybackControls, type PlaybackReadoutItem } from '../map/playback-controls'
import { usePlayback } from '../map/use-playback'
import type { PlaybackOverlay } from '../map/use-playback-layer'
import {
  ROUTE_PLAYBACK_SECONDS,
  ROUTE_PLAYBACK_SPEEDS,
  buildRouteTrack,
  isRoutePlayable,
  routePositionAt,
  routeTrailAt,
} from './route-playback'
import { useMapOverlay } from '../map/use-map-overlay'
import { CloseButton, ExpandButton, FitButton, OVERLAY_OPEN_CLASS } from '../map/overlay-buttons'

// MapLibre touches window / WebGL — load client-only, no SSR.
const RouteMap = dynamic(() => import('./route-map'), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded-lg bg-[var(--muted)]" />,
})

interface RouteMapFrameProps {
  geometry: { type: 'LineString'; coordinates: number[][] }
  bbox: [number, number, number, number]
  summary: RouteSummaryProps
}

/**
 * The route map card. ONE MapLibre instance: the same container is restyled
 * from inline to a fixed full-screen overlay (no remount), and RouteMap
 * resizes and refits when `fullscreen` changes.

 * Open/close, Back, Escape, scroll lock and focus live in useMapOverlay.
 */
export function RouteMapFrame({ geometry, bbox, summary }: RouteMapFrameProps) {
  const t = useT()
  const locale = useLocale()
  const { open, openMap, closeMap, onKeyDown, triggerRef, closeRef, dialogRef } = useMapOverlay()
  const [fitSignal, setFitSignal] = useState(0)

  // Constant-speed animation of the course by distance (no time data on a proposal).
  // Cumulative distances are computed once per geometry.
  const track = useMemo(() => buildRouteTrack(geometry.coordinates), [geometry])
  const playable = isRoutePlayable(track)
  const playback = usePlayback({
    duration: playable ? ROUTE_PLAYBACK_SECONDS : 0,
    speeds: ROUTE_PLAYBACK_SPEEDS,
  })
  const { restart } = playback
  // A new proposal starts again from the beginning, paused.
  useEffect(() => {
    restart()
  }, [track, restart])
  const position = playable ? routePositionAt(track, playback.time) : null
  const trail = useMemo(
    () => (playable && !playback.trailDegraded ? routeTrailAt(track, playback.trailTime) : null),
    [playable, track, playback.trailTime, playback.trailDegraded]
  )
  const overlay: PlaybackOverlay | null = position
    ? { position: [position.lng, position.lat], trail }
    : null
  const readout: PlaybackReadoutItem[] = position
    ? [
        {
          key: 'distance',
          label: t('playback.distance'),
          value: formatDistance(position.distance, 'metric', locale),
        },
      ]
    : []
  const controls = (compact: boolean) => (
    <PlaybackControls
      playback={playback}
      readout={readout}
      groupLabel={t('routePlayback.group')}
      note={t('routePlayback.note')}
      compact={compact}
    />
  )

  return (
    <div>
      <div className="short-landscape:h-[calc(100dvh-14rem)] relative h-[320px] w-full">
        <div
          ref={dialogRef}
          {...(open
            ? { role: 'dialog', 'aria-modal': true, 'aria-label': t('routes.mapDialog') }
            : {})}
          onKeyDown={onKeyDown}
          className={
            open
              ? OVERLAY_OPEN_CLASS
              : 'relative h-full w-full [&_.maplibregl-ctrl-top-right]:mt-14'
          }
        >
          <RouteMap
            geometry={geometry}
            bbox={bbox}
            fullscreen={open}
            fitSignal={fitSignal}
            playback={overlay}
            className={open ? 'h-full w-full' : 'h-full w-full overflow-hidden rounded-lg'}
          />

          {!open && (
            <ExpandButton
              buttonRef={triggerRef}
              onClick={openMap}
              label={t('routes.viewFullscreen')}
              className="absolute top-2 right-2"
            />
          )}

          {open && (
            <>
              <div
                className="short-landscape:inset-x-auto short-landscape:left-0 short-landscape:flex-col short-landscape:pr-0 pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 pr-14"
                style={{
                  paddingTop: 'max(env(safe-area-inset-top), 0.75rem)',
                  paddingLeft: 'max(env(safe-area-inset-left), 0.75rem)',
                }}
              >
                <CloseButton
                  buttonRef={closeRef}
                  onClick={closeMap}
                  label={t('routes.closeFullscreen')}
                  className="pointer-events-auto shrink-0"
                />
                <div
                  aria-hidden="true"
                  className="short-landscape:flex-col short-landscape:items-start short-landscape:gap-1 short-landscape:rounded-2xl short-landscape:py-2 flex min-h-11 min-w-0 items-center gap-3 rounded-full bg-white px-4 text-sm font-semibold text-slate-900 tabular-nums shadow-md ring-1 ring-black/10"
                >
                  <span>{formatDistance(summary.distanceM, 'metric', locale)}</span>
                  <span>↑ {Math.round(summary.ascentM)} m</span>
                  <span className="truncate">
                    {summary.terrain === 'flat' ? t('routes.flatter') : t('routes.hillier')}
                  </span>
                </div>
              </div>
              {/* Full text summary for screen readers (the visible strip is a compact duplicate). */}
              <div className="sr-only">
                <RouteSummary {...summary} />
              </div>
              {/* Bottom stack: fit button above the playback panel (safe-area insets, compact in short landscape). */}
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-end gap-2"
                style={{
                  paddingRight: 'max(env(safe-area-inset-right), 0.5rem)',
                  paddingLeft: 'max(env(safe-area-inset-left), 0.5rem)',
                  paddingBottom: 'max(env(safe-area-inset-bottom), 0.5rem)',
                }}
              >
                <FitButton
                  onClick={() => setFitSignal((n) => n + 1)}
                  label={t('routes.fit')}
                  className="pointer-events-auto"
                />
                {playable && (
                  <div className="short-landscape:p-2 pointer-events-auto w-full rounded-xl bg-[var(--card)] p-3 text-[var(--foreground)] shadow-md ring-1 ring-black/10">
                    {controls(true)}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {!open && playable && controls(false)}
    </div>
  )
}
