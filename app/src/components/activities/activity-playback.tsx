'use client'

import dynamic from 'next/dynamic'
import { useEffect, useMemo } from 'react'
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

// MapLibre touches window / WebGL: load client-only, no SSR.
const ActivityMap = dynamic(() => import('./activity-map'), {
  ssr: false,
  loading: () => <div className="h-[320px] w-full rounded-lg bg-[var(--muted)] animate-pulse" />,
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

  return (
    <>
      <ActivityMap path={path} playback={overlay} />
      {available && <PlaybackControls playback={playback} readout={readout} speedHint={speedHint} />}
    </>
  )
}
