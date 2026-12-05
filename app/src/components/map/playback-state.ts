/**
 * Pure playback state transitions and the render-cost guards, kept free of
 * React and the DOM so they can be unit tested (AGENTS.md #81).
 */

/** Fixed speeds used when no duration is known (see adaptiveSpeeds for activities). */
export const PLAYBACK_SPEEDS = [1, 10, 60] as const

/**
 * Wall-clock seconds a replay should last at the slow, default and fast chip.
 * The default is rounded UP to a round multiplier (so it never exceeds this
 * target); slow and fast snap to the nearest one.
 */
export const TARGET_REPLAY_SECONDS = [60, 25, 10] as const

/** The default replay must finish within this many wall-clock seconds (up to MAX_GUARANTEED_DURATION). */
export const MAX_DEFAULT_REPLAY_SECONDS = 30

/** Round multipliers the chips snap to. Min 1x, max 2000x. */
export const NICE_SPEEDS = [1, 2, 5, 10, 20, 30, 60, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000] as const

/** Longest activity (seconds) for which the default is guaranteed to replay in under 30 s: 25 s x 1000x. */
export const MAX_GUARANTEED_DURATION = TARGET_REPLAY_SECONDS[1] * 1000

export interface AdaptiveSpeeds {
  /** Three distinct, ascending multipliers (slow, default, fast). */
  speeds: [number, number, number]
  /** The speed selected on mount (the middle chip). */
  defaultSpeed: number
}

const LAST = NICE_SPEEDS.length - 1

/** Index of the NICE_SPEEDS entry closest to `raw` on a log scale. */
function nearestNice(raw: number): number {
  const target = Math.log(Math.min(Math.max(raw, NICE_SPEEDS[0]), NICE_SPEEDS[LAST]))
  let best = 0
  for (let i = 1; i <= LAST; i++) {
    if (Math.abs(Math.log(NICE_SPEEDS[i]) - target) < Math.abs(Math.log(NICE_SPEEDS[best]) - target)) best = i
  }
  return best
}

/** Index of the smallest NICE_SPEEDS entry that is at least `raw` (the last one if none). */
function ceilNice(raw: number): number {
  const i = NICE_SPEEDS.findIndex((n) => n >= raw)
  return i === -1 ? LAST : i
}

/**
 * Speeds for an activity of `duration` seconds. The default (middle chip,
 * selected on mount) is the smallest round multiplier that replays in at most
 * 25 s, so it finishes in under 30 s for any run up to MAX_GUARANTEED_DURATION
 * (about 6.9 h). Slow targets about 60 s and fast about 10 s, snapped to the
 * nearest round value. Speeds are clamped to 1..2000x; when snapping or
 * clamping makes chips collide, the neighbours move one step so the three stay
 * distinct and ascending. An unknown duration (0, negative, NaN) falls back to
 * the fixed PLAYBACK_SPEEDS.
 */
export function adaptiveSpeeds(duration: number): AdaptiveSpeeds {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { speeds: [...PLAYBACK_SPEEDS], defaultSpeed: PLAYBACK_SPEEDS[1] }
  }
  const [slow, def, fast] = TARGET_REPLAY_SECONDS
  // The middle chip needs one step above it (fast) and one below it (slow).
  const b = Math.min(Math.max(ceilNice(duration / def), 1), LAST - 1)
  const a = Math.min(nearestNice(duration / slow), b - 1)
  const c = Math.max(nearestNice(duration / fast), b + 1)
  const speeds: [number, number, number] = [NICE_SPEEDS[a], NICE_SPEEDS[b], NICE_SPEEDS[c]]
  return { speeds, defaultSpeed: speeds[1] }
}

/** Approximate wall-clock length of a replay, rounded to whole seconds (under 2 min) or minutes. */
export function replayLength(duration: number, speed: number): { unit: 's' | 'min'; value: number } {
  const seconds = Number.isFinite(duration) && speed > 0 ? Math.max(0, duration / speed) : 0
  return seconds < 120
    ? { unit: 's', value: Math.max(1, Math.round(seconds)) }
    : { unit: 'min', value: Math.round(seconds / 60) }
}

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
