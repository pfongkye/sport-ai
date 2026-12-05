'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  INITIAL_PLAYBACK,
  PLAYBACK_SPEEDS,
  advance,
  createFrameBudget,
  pause as pausedState,
  play as playingState,
  restart as restartedState,
  seek as seekedState,
  shouldUpdateTrail,
  withSpeed,
  type PlaybackState,
} from './playback-state'

export interface UsePlaybackOptions {
  /** Playable seconds. 0 disables playback. */
  duration: number
  /** Selectable speed multipliers. Defaults to PLAYBACK_SPEEDS (activities); routes pass their own. */
  speeds?: readonly number[]
  /** Speed selected on mount. Defaults to 1x. */
  defaultSpeed?: number
}

export interface PlaybackApi extends PlaybackState {
  duration: number
  speeds: readonly number[]
  /** Time for the progressive trail: follows `time`, but is refreshed at most ~10 times per second while playing. */
  trailTime: number
  /** True once frame times degraded: draw the moving dot only, no trail (latched until restart). */
  trailDegraded: boolean
  play: () => void
  pause: () => void
  toggle: () => void
  seek: (time: number) => void
  restart: () => void
  setSpeed: (speed: number) => void
}

/**
 * requestAnimationFrame playback clock. Never autoplays (also under
 * prefers-reduced-motion: motion only starts when the user presses play).
 * Time advances by performance.now()-style frame deltas capped at
 * MAX_FRAME_DT_MS, so a throttled tab does not make the dot jump.
 */
export function usePlayback({ duration, speeds = PLAYBACK_SPEEDS, defaultSpeed }: UsePlaybackOptions): PlaybackApi {
  const [state, setState] = useState<PlaybackState>(() => withSpeed(INITIAL_PLAYBACK, defaultSpeed ?? INITIAL_PLAYBACK.speed))
  const [trailTime, setTrailTime] = useState(0)
  const [trailDegraded, setTrailDegraded] = useState(false)
  const stateRef = useRef(state)

  const commit = useCallback((next: PlaybackState) => {
    stateRef.current = next
    setState(next)
    setTrailTime(next.time)
  }, [])

  useEffect(() => {
    if (!state.playing) return
    const budget = createFrameBudget()
    let last = performance.now()
    let lastTrail: number | null = null
    let raf = 0
    const tick = (now: number) => {
      const prev = stateRef.current
      const next = advance(prev, now - last, duration)
      last = now
      stateRef.current = next
      setState(next)
      // The trail is rebuilt at ~10 Hz; the final frame always flushes.
      if (!next.playing || shouldUpdateTrail(now, lastTrail)) {
        lastTrail = now
        setTrailTime(next.time)
      }
      if (budget.record(now)) setTrailDegraded(true)
      if (next.playing) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [state.playing, duration])

  return {
    ...state,
    duration,
    speeds,
    trailTime,
    trailDegraded,
    play: useCallback(() => commit(playingState(stateRef.current, duration)), [commit, duration]),
    pause: useCallback(() => commit(pausedState(stateRef.current)), [commit]),
    toggle: useCallback(
      () => commit(stateRef.current.playing ? pausedState(stateRef.current) : playingState(stateRef.current, duration)),
      [commit, duration]
    ),
    seek: useCallback((time: number) => commit(seekedState(stateRef.current, time, duration)), [commit, duration]),
    restart: useCallback(() => {
      setTrailDegraded(false)
      commit(restartedState(stateRef.current))
    }, [commit]),
    setSpeed: useCallback((speed: number) => {
      const next = withSpeed(stateRef.current, speed)
      stateRef.current = next
      setState(next)
    }, []),
  }
}
