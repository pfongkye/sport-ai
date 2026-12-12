import type { StreamPoint } from '../series'

/** Degrees of latitude per metre along a meridian (Earth radius 6 371 000 m, same as haversineM). */
const DEG_PER_M = 180 / (Math.PI * 6371000)

export interface Phase {
  seconds: number
  /** Constant speed in m/s. */
  speed: number
  hr?: number
}

/**
 * A straight run recorded once per second. Each phase holds a constant speed, so the
 * distance at any time is known exactly and tests can assert exact values.
 */
export function syntheticRun(phases: Phase[]) {
  const latlng: StreamPoint[] = [{ t: 0, v: [45, 5] }]
  const heartrate: StreamPoint[] = []
  const altitude: StreamPoint[] = [{ t: 0, v: 100 }]
  let t = 0
  let d = 0
  for (const p of phases) {
    for (let i = 0; i < p.seconds; i++) {
      t += 1
      d += p.speed
      latlng.push({ t, v: [45 + d * DEG_PER_M, 5] })
      altitude.push({ t, v: 100 + d * 0.01 }) // climbs 1 m per 100 m
      if (p.hr != null) heartrate.push({ t, v: p.hr })
    }
  }
  return { latlng, heartrate, altitude, totalM: d, totalS: t }
}

/** Warm-up, 2 sets of 4 × 100 m (15 s each, 30 s walking rest), 180 s between sets, cool-down. */
export function twoByFourByHundred() {
  const phases: Phase[] = [{ seconds: 120, speed: 3, hr: 130 }]
  for (let set = 0; set < 2; set++) {
    for (let rep = 0; rep < 4; rep++) {
      phases.push({ seconds: 15, speed: 100 / 15, hr: 170 + rep })
      if (rep < 3) phases.push({ seconds: 30, speed: 1.2, hr: 155 })
    }
    if (set === 0) phases.push({ seconds: 180, speed: 1.2, hr: 120 })
  }
  phases.push({ seconds: 90, speed: 3, hr: 125 })
  return syntheticRun(phases)
}
