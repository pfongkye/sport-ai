/**
 * Chart sync: the activity playhead (stream time, seconds) is shared with the
 * charts through a tiny external store, NOT React state in the activity page.
 * The map card publishes at ~10 Hz and only the charts that subscribe
 * re-render, never the whole page (AGENTS.md #82).
 */
import { valueAtTime, type TimedStreamPoint } from './playback-geo'

export interface PlayheadStore {
  get(): number | null
  set(t: number | null): void
  subscribe(listener: () => void): () => void
}

export function createPlayheadStore(): PlayheadStore {
  let value: number | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(t) {
      if (t === value) return
      value = t
      listeners.forEach((l) => l())
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export interface ChartPlayhead {
  /** Time of the chart datum nearest to the playhead: where the cursor line is drawn. */
  t: number
  /** Interpolated value at the playhead (valueAtTime). */
  v: number
}

/**
 * Cursor position and value for a chart whose data is `data` (ascending `t`).
 * Null when the playhead is unset, the chart is empty, or the stream has no
 * value near `t` (gap or out of range), so no stale cursor is drawn.
 */
export function chartPlayhead(
  data: ReadonlyArray<TimedStreamPoint>,
  t: number | null,
  maxGapSeconds?: number
): ChartPlayhead | null {
  if (t === null || data.length === 0) return null
  const v = valueAtTime(data, t, maxGapSeconds)
  if (v === null) return null
  let lo = 0
  let hi = data.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (data[mid].t <= t) lo = mid
    else hi = mid
  }
  const nearest = t - data[lo].t <= data[hi].t - t ? data[lo] : data[hi]
  return { t: nearest.t, v }
}
