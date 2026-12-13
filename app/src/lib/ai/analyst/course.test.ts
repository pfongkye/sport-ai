import { describe, it, expect } from 'vitest'
import type { LapSplit } from '@/types/activity'
import { COURSE_MATCH, locateLaps } from './course'
import { buildRunSeries } from './series'
import { E, N, S, W, routeRun, type Leg } from './__fixtures__/route'

const track = (legs: Leg[], opts?: Parameters<typeof routeRun>[1]) => buildRunSeries({ latlng: routeRun(legs, opts) })!.track!
const leg = (dir: { dx: number; dy: number }, m: number, speed: number): Leg => ({ ...dir, m, speed })

/** Reference: 1000 m east (lap 1), 400 m north (lap 2), 400 m east (lap 3), at 4 m/s; laps split where the legs change. */
const REF_LEGS = [leg(E, 1000, 4), leg(N, 400, 4), leg(E, 400, 4)]
const REF_LAPS: LapSplit[] = [
  { lapIndex: 1, startTimeS: 0, durationS: 250, distanceM: 1000 },
  { lapIndex: 2, startTimeS: 250, durationS: 100, distanceM: 400 },
  { lapIndex: 3, startTimeS: 350, durationS: 100, distanceM: 400 },
]
const ref = () => ({ track: track(REF_LEGS), laps: REF_LAPS })
const times = (locs: ReturnType<typeof locateLaps>) => locs.map((l) => (l.ok ? l.passes.map((p) => Math.round(p.durationS)) : l.reason))

describe('COURSE_MATCH', () => {
  it('pins the thresholds (change them on purpose)', () => {
    expect(COURSE_MATCH).toEqual({ endpointRadiusM: 25, pathToleranceM: 30, pathSampleStepM: 25, trackEdgeToleranceS: 10, minLapM: 100, lengthToleranceM: 50, lengthToleranceRatio: 0.1 })
  })
})

describe('locateLaps', () => {
  it('times the same road at another speed', () => {
    const other = track([leg(E, 1000, 5), leg(N, 400, 5), leg(E, 400, 5)])
    expect(times(locateLaps(ref(), { track: other }, [1, 2, 3]))).toEqual([[200], [80], [80]])
  })

  it('finds the laps when the other run starts somewhere else (distance from start would be wrong)', () => {
    // starts 600 m west and 300 m south, joins the route at its start, then runs it
    const other = track([leg(N, 300, 5), leg(E, 600, 5), leg(E, 1000, 5), leg(N, 400, 5), leg(E, 400, 5)], { x0: -600, y0: -300 })
    expect(times(locateLaps(ref(), { track: other }, [1, 2, 3]))).toEqual([[200], [80], [80]])
  })

  it('reports every pass on a loop course, in order, never one picked', () => {
    // a square loop that contains lap 2 (north side), run twice: 4 m/s then 5 m/s
    const loop = (v: number) => [leg(E, 1000, v), leg(N, 400, v), leg(W, 1000, v), leg(S, 400, v)]
    const other = track([...loop(4), ...loop(5)])
    const lap2 = locateLaps(ref(), { track: other }, [2])[0]
    expect(lap2.ok && lap2.passes.map((p) => Math.round(p.durationS))).toEqual([100, 80])
  })

  it('rejects another road between the same two points (detour)', () => {
    // from the start of lap 1 to its end via 300 m north, 1000 m east, 300 m south
    const other = track([leg(N, 300, 4), leg(E, 1000, 4), leg(S, 300, 4)])
    expect(times(locateLaps(ref(), { track: other }, [1]))).toEqual([[]])
  })

  it('rejects the same road in the opposite direction', () => {
    const other = track([leg(W, 400, 4), leg(S, 400, 4), leg(W, 1000, 4)], { x0: 1400, y0: 400 })
    expect(times(locateLaps(ref(), { track: other }, [1, 2, 3]))).toEqual([[], [], []])
  })

  it('matches with up to 10 m of wandering GPS error, and rejects a parallel street 45 m away', () => {
    const noisy = track([leg(E, 1000, 5), leg(N, 400, 5), leg(E, 400, 5)], { noiseM: 10, seed: 7 })
    const r = locateLaps(ref(), { track: noisy }, [1, 2, 3])
    expect(r.every((l) => l.ok && l.passes.length === 1)).toBe(true)
    // within about 2 s of the true 200 s: endpoints are located to a few metres
    expect(r[0].ok && Math.abs(r[0].passes[0].durationS - 200)).toBeLessThan(3)
    const parallel = track([leg(E, 1000, 5)], { y0: 45 })
    expect(times(locateLaps(ref(), { track: parallel }, [1]))).toEqual([[]])
  })

  it('refuses laps too short to locate, and laps outside the reference track', () => {
    const laps: LapSplit[] = [
      { lapIndex: 1, startTimeS: 0, durationS: 20, distanceM: 80 },
      { lapIndex: 2, startTimeS: 20, durationS: 430, distanceM: 1720 },
      { lapIndex: 3, startTimeS: 9000, durationS: 50, distanceM: 200 },
    ]
    const r = locateLaps({ track: track(REF_LEGS), laps }, { track: track(REF_LEGS) }, [1, 3])
    expect(times(r)).toEqual(['too_short_to_locate', 'outside_reference_track'])
  })

  it('handles closed laps (a track loop): one pass per loop', () => {
    const loop = (v: number) => [leg(E, 100, v), leg(N, 100, v), leg(W, 100, v), leg(S, 100, v)]
    const refTrack = track(loop(4))
    const laps: LapSplit[] = [{ lapIndex: 1, startTimeS: 0, durationS: 100, distanceM: 400 }]
    const other = track([...loop(5), ...loop(4), ...loop(5)])
    const r = locateLaps({ track: refTrack, laps }, { track: other }, [1])[0]
    expect(r.ok && r.passes.map((p) => Math.round(p.durationS))).toEqual([80, 100, 80])
  })

  it('returns nothing without a track', () => {
    expect(locateLaps({ track: [], laps: REF_LAPS }, { track: track(REF_LEGS) }, [1])).toEqual([])
  })
})
