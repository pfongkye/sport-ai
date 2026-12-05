/**
 * Pure playback state transitions and the render-cost guards, kept free of
 * React and the DOM so they can be unit tested (AGENTS.md #81).
 */

export const PLAYBACK_SPEEDS = [1, 10, 60] as const

export interface PlaybackState {
  /** Elapsed seconds, 0..duration. */
  time: number
  playing: boolean
  speed: number
}

export const INITIAL_PLAYBACK: PlaybackState = { time: 0, playing: false, speed: 1 }

/** A throttled tab can deliver one huge frame delta; cap it so the dot does not jump. */
export const MAX_FRAME_DT_MS = 250

/** Advance by `dtMs` of wall clock at the current speed. Stops (and clamps) at `duration`. */
export function advance(state: PlaybackState, dtMs: number, duration: number): PlaybackState {
  if (!state.playing) return state
  const dt = Math.min(Math.max(Number.isFinite(dtMs) ? dtMs : 0, 0), MAX_FRAME_DT_MS)
  const time = Math.min(duration, state.time + (dt / 1000) * state.speed)
  return time >= duration ? { ...state, time: duration, playing: false } : { ...state, time }
}

export function seek(state: PlaybackState, time: number, duration: number): PlaybackState {
  const t = Number.isFinite(time) ? Math.min(duration, Math.max(0, time)) : 0
  // Seeking to the very end while playing ends playback.
  return { ...state, time: t, playing: state.playing && t < duration }
}

/** Play; from the end it starts over. A zero duration cannot play. */
export function play(state: PlaybackState, duration: number): PlaybackState {
  if (!(duration > 0)) return state
  return { ...state, time: state.time >= duration ? 0 : state.time, playing: true }
}

export function pause(state: PlaybackState): PlaybackState {
  return state.playing ? { ...state, playing: false } : state
}

/** Back to 0, paused (no autoplay). Speed is kept. */
export function restart(state: PlaybackState): PlaybackState {
  return { ...state, time: 0, playing: false }
}

export function withSpeed(state: PlaybackState, speed: number): PlaybackState {
  return Number.isFinite(speed) && speed > 0 ? { ...state, speed } : state
}

/** The progressive trail is rebuilt at most this often (about 10 Hz). */
export const TRAIL_INTERVAL_MS = 100

export function shouldUpdateTrail(nowMs: number, lastUpdateMs: number | null, intervalMs = TRAIL_INTERVAL_MS): boolean {
  return lastUpdateMs === null || nowMs - lastUpdateMs >= intervalMs
}

/**
 * Frame budget. Documented trigger: when the MEDIAN interval between the last
 * 30 animation frames exceeds 50 ms (below 20 fps), the progressive trail is
 * turned off and only the moving dot keeps updating. Median, not mean, so one
 * long hitch (tab switch, GC) does not trip it. The decision is latched for
 * the rest of the playback session (until restart); it never turns back on by
 * itself, which avoids flicker between the two modes.
 */
export const FRAME_WINDOW = 30
export const MAX_MEDIAN_FRAME_MS = 50

/** True when `intervals` holds a full window whose median is above `maxMedianMs`. */
export function evaluateFrames(
  intervals: ReadonlyArray<number>,
  windowSize = FRAME_WINDOW,
  maxMedianMs = MAX_MEDIAN_FRAME_MS
): boolean {
  if (intervals.length < windowSize) return false
  const recent = intervals.slice(-windowSize).sort((a, b) => a - b)
  const mid = recent.length >> 1
  const median = recent.length % 2 ? recent[mid] : (recent[mid - 1] + recent[mid]) / 2
  return median > maxMedianMs
}

export interface FrameBudget {
  /** Record an animation frame timestamp (ms). Returns true once degraded. */
  record(nowMs: number): boolean
  readonly degraded: boolean
}

export function createFrameBudget(windowSize = FRAME_WINDOW, maxMedianMs = MAX_MEDIAN_FRAME_MS): FrameBudget {
  const intervals: number[] = []
  let last: number | null = null
  let degraded = false
  return {
    record(nowMs) {
      if (last !== null && !degraded) {
        intervals.push(nowMs - last)
        if (intervals.length > windowSize) intervals.shift()
        degraded = evaluateFrames(intervals, windowSize, maxMedianMs)
      }
      last = nowMs
      return degraded
    },
    get degraded() {
      return degraded
    },
  }
}
