'use client'

import dynamic from 'next/dynamic'
import { useEffect, useMemo, useState } from 'react'
import { useLocale, useT } from '@/lib/i18n/client'
import { formatDistance, formatPace } from '@/lib/utils'
import { toTimedLngLatLine } from '../map/activity-geo'
import type { PlayheadStore } from '../map/chart-playhead'
import {
  cumulativeDistances,
  normalizeTimes,
  playbackDuration,
  positionAtTime,
  trailUpTo,
  type LngLat,
  valueAtTime,
  type TimedStreamPoint,
} from '../map/playback-geo'
import { PlaybackControls, type PlaybackReadoutItem } from '../map/playback-controls'
import { adaptiveSpeeds, replayLength } from '../map/playback-state'
import { usePlayback } from '../map/use-playback'
import type { PlaybackOverlay } from '../map/use-playback-layer'
import { useMapOverlay } from '../map/use-map-overlay'
import { CloseButton, ExpandButton, FitButton, OVERLAY_OPEN_CLASS } from '../map/overlay-buttons'

// MapLibre touches window / WebGL: load client-only, no SSR.
const ActivityMap = dynamic(() => import('./activity-map'), {
  ssr: false,
  loading: () => <div className="h-full w-full rounded-lg bg-[var(--muted)] animate-pulse" />,
})

interface ActivityPlaybackProps {
  /** The activity's latlng stream: { t seconds, v: [lat, lng] }. */
  latlng: { t: number; v: [number, number] }[]
  heartrate?: TimedStreamPoint[]
  pace?: TimedStreamPoint[]
  /** Shared playhead for chart sync, published at ~10 Hz (the trail clock). Optional. */
  playhead?: PlayheadStore
}

/**
 * Activity map plus playback controls. The marker moves by real elapsed time
 * (interpolated between GPS points); the same overlay drives MapLibre and the
 * SVG fallback. Controls are hidden when there is nothing to play (fewer than
 * two points or no time span). Playback state lives here, not in the whole
 * activity page, so 60 fps updates re-render only the map card. Charts follow
 * through `playhead`, an external store written from the ~10 Hz trail clock.
 */
export function ActivityPlayback({ latlng, heartrate, pace, playhead }: ActivityPlaybackProps) {
  const t = useT()
  const locale = useLocale()
  const { open, openMap, closeMap, onKeyDown, triggerRef, closeRef, dialogRef } = useMapOverlay()
  const [fitSignal, setFitSignal] = useState(0)
  const path = useMemo(() => latlng.map((p) => p.v), [latlng])
  const track = useMemo(() => {
    const { line, times: raw } = toTimedLngLatLine(latlng)
    const times = normalizeTimes(raw)
    return { line, times, origin: raw[0] ?? 0, cumulative: cumulativeDistances(line), duration: playbackDuration(times) }
  }, [latlng])
  const available = track.line.length > 1 && track.duration > 0
  const { speeds, defaultSpeed } = useMemo(() => adaptiveSpeeds(track.duration), [track.duration])
  const playback = usePlayback({ duration: available ? track.duration : 0, speeds, defaultSpeed })
  const speedHint = (speed: number) => {
    const { unit, value } = replayLength(track.duration, speed)
    return t(unit === 's' ? 'playback.approxSeconds' : 'playback.approxMinutes', { n: value })
  }

  // Chart sync: stream time of the throttled trail clock (not the 60 fps clock).
  const trailAt = track.origin + playback.trailTime
  useEffect(() => {
    if (!playhead || !available) return
    playhead.set(trailAt)
  }, [playhead, available, trailAt])
  useEffect(() => () => playhead?.set(null), [playhead])

  const position = available ? positionAtTime(track.line, track.cumulative, track.times, playback.time) : null
  const trail = useMemo(() => {
    if (!available || playback.trailDegraded) return null
    const head = positionAtTime(track.line, track.cumulative, track.times, playback.trailTime)
    return head ? (trailUpTo(track.line, head).coordinates as LngLat[]) : null
  }, [available, track, playback.trailTime, playback.trailDegraded])
  const overlay: PlaybackOverlay | null = position ? { position: [position.lng, position.lat], trail } : null

  const readout: PlaybackReadoutItem[] = []
  if (position) {
    readout.push({ key: 'distance', label: t('playback.distance'), value: formatDistance(position.distance, 'metric', locale) })
    const at = track.origin + playback.time
    const pv = pace ? valueAtTime(pace, at) : null
    if (pv !== null && pv > 0) readout.push({ key: 'pace', label: t('playback.pace'), value: formatPace(Math.round(pv)) })
    const hv = heartrate ? valueAtTime(heartrate, at) : null
    if (hv !== null) readout.push({ key: 'hr', label: t('playback.hr'), value: `${Math.round(hv)} bpm` })
  }

  const controls = (compact: boolean) =>
    available && (
      <PlaybackControls
        playback={playback}
        readout={readout}
        speedHint={speedHint}
        compact={compact}
      />
    )

  // ONE map instance: the same container is restyled from inline to a fixed overlay (no remount),
  // so playback state and the trail carry over.
  return (
    <>
      <div className="short-landscape:h-[calc(100dvh-14rem)] relative h-[320px] w-full">
        <div
          ref={dialogRef}
          {...(open
            ? { role: 'dialog', 'aria-modal': true, 'aria-label': t('map.activityDialog') }
            : {})}
          onKeyDown={onKeyDown}
          className={
            open
              ? // The playback panel covers the bottom edge: move the OSM attribution under the zoom buttons.
                `${OVERLAY_OPEN_CLASS} [&_.maplibregl-ctrl-bottom-right]:top-[calc(max(env(safe-area-inset-top),0.75rem)+4.5rem)] [&_.maplibregl-ctrl-bottom-right]:bottom-auto [&_.maplibregl-ctrl-bottom-right]:mr-[max(env(safe-area-inset-right),0.5rem)]`
              : 'relative h-full w-full [&_.maplibregl-ctrl-top-right]:mt-14'
          }
        >
          <ActivityMap
            path={path}
            playback={overlay}
            fullscreen={open}
            fitSignal={fitSignal}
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
                className="short-landscape:inset-x-auto short-landscape:left-0 pointer-events-none absolute inset-x-0 top-0 flex items-start pr-14"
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
              </div>
              {/* Bottom stack: fit button above the playback panel (safe-area insets, compact in short landscape). */}
              <div
                className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-end gap-2"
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
                {available && (
                  <div className="short-landscape:p-2 pointer-events-auto w-full rounded-xl bg-[var(--card)] p-3 text-[var(--foreground)] shadow-md ring-1 ring-black/10">
                    {controls(true)}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {!open && controls(false)}
    </>
  )
}
