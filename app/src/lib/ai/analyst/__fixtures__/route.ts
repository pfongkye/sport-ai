import type { StreamPoint } from '../series'

const R = 6371000
const LAT0 = 45
const LNG0 = 5

/** A leg of a route: run `m` metres heading (dx, dy) (unit vector, east and north) at `speed` m/s. */
export interface Leg {
  m: number
  dx: number
  dy: number
  speed: number
}

/**
 * Deterministic GPS error in [-1, 1] that wanders slowly (periods of 40 to 90 s), like a watch:
 * independent random jumps every second would zigzag the path and inflate its length far more
 * than real watch GPS does.
 */
function noise(t: number, seed: number): number {
  return 0.6 * Math.sin(t / 7 + seed) + 0.4 * Math.sin(t / 14 + 2 * seed)
}

/**
 * A run along straight legs, one GPS point per second, starting at (x0, y0) metres from a fixed
 * origin. `noiseM` adds a slowly wandering error of up to that many metres (GPS error).
 */
export function routeRun(legs: Leg[], opts: { x0?: number; y0?: number; noiseM?: number; seed?: number } = {}) {
  let x = opts.x0 ?? 0
  let y = opts.y0 ?? 0
  let t = 0
  const pts: StreamPoint[] = []
  const toLatLng = (px: number, py: number): [number, number] => [
    LAT0 + (py / R) * (180 / Math.PI),
    LNG0 + (px / (R * Math.cos((LAT0 * Math.PI) / 180))) * (180 / Math.PI),
  ]
  const push = () => {
    const n = opts.noiseM ?? 0
    pts.push({ t, v: toLatLng(x + n * noise(t, opts.seed ?? 1), y + n * noise(t + 1000, opts.seed ?? 1)) })
  }
  push()
  for (const leg of legs) {
    let left = leg.m
    while (left > 1e-9) {
      const step = Math.min(leg.speed, left)
      x += leg.dx * step
      y += leg.dy * step
      left -= step
      t += step / leg.speed
      push()
    }
  }
  return pts
}

export const E = { dx: 1, dy: 0 }
export const W = { dx: -1, dy: 0 }
export const N = { dx: 0, dy: 1 }
export const S = { dx: 0, dy: -1 }
