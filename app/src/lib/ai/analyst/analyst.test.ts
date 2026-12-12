import { describe, it, expect } from 'vitest'
import { buildRunSeries, distanceAtTime, timeAtDistance, type StreamPoint } from './series'
import { bestNonOverlapping, measureByDistance, measureByTime, sampleEvery } from './segments'
import { detectIntervals } from './intervals'
import { syntheticRun, twoByFourByHundred } from './__fixtures__/synthetic-run'

function seriesOf(run: ReturnType<typeof syntheticRun>) {
  const s = buildRunSeries({ latlng: run.latlng, heartrate: run.heartrate, altitude: run.altitude })
  if (!s) throw new Error('series expected')
  return s
}

describe('series', () => {
  it('derives distance from GPS and interpolates time and distance both ways', () => {
    const s = seriesOf(syntheticRun([{ seconds: 100, speed: 5 }]))
    expect(s.distanceSource).toBe('gps')
    expect(s.totalM).toBeCloseTo(500, 0)
    expect(timeAtDistance(s, 100)).toBeCloseTo(20, 1)
    expect(timeAtDistance(s, 102.5)).toBeCloseTo(20.5, 1)
    expect(distanceAtTime(s, 10.5)).toBeCloseTo(52.5, 0)
    expect(timeAtDistance(s, 501)).toBeNull()
  })

  it('falls back to the pace stream when there is no GPS', () => {
    const pace: StreamPoint[] = Array.from({ length: 61 }, (_, t) => ({ t, v: 200 })) // 200 s/km = 5 m/s
    const s = buildRunSeries({ pace })!
    expect(s.distanceSource).toBe('pace')
    expect(s.totalM).toBeCloseTo(300, 0)
  })

  it('returns null with no usable distance stream', () => {
    expect(buildRunSeries({})).toBeNull()
    expect(buildRunSeries({ heartrate: [{ t: 0, v: 100 }, { t: 1, v: 101 }] })).toBeNull()
  })
})

describe('measure', () => {
  it('measures a 100 m segment exactly: time, pace, heart rate, net elevation', () => {
    const s = seriesOf(syntheticRun([{ seconds: 60, speed: 5, hr: 150 }]))
    const m = measureByDistance(s, 100, 200)!
    expect(m.distanceM).toBe(100)
    expect(m.durationS).toBeCloseTo(20, 1)
    expect(m.paceSPerKm).toBeCloseTo(200, 0)
    expect(m.avgHrBpm).toBeCloseTo(150, 5)
    expect(m.elevationDeltaM).toBeCloseTo(1, 1)
  })

  it('reports null (not zero) for heart rate when the run has no heart-rate stream', () => {
    const s = buildRunSeries({ latlng: syntheticRun([{ seconds: 30, speed: 4 }]).latlng })!
    const m = measureByDistance(s, 0, 50)!
    expect(m.avgHrBpm).toBeNull()
    expect(m.maxHrBpm).toBeNull()
    expect(m.elevationDeltaM).toBeNull()
  })

  it('returns null outside the recording', () => {
    const s = seriesOf(syntheticRun([{ seconds: 20, speed: 5 }]))
    expect(measureByDistance(s, 50, 500)).toBeNull()
    expect(measureByTime(s, 10, 90)).toBeNull()
  })

  it('samples consecutive 100 m segments that add up to the whole distance', () => {
    const s = seriesOf(syntheticRun([{ seconds: 45, speed: 5 }]))
    const rows = sampleEvery(s, 100, 0, s.totalM)
    expect(rows.map((r) => Math.round(r.distanceM))).toEqual([100, 100, 25])
    expect(rows.reduce((a, r) => a + r.durationS, 0)).toBeCloseTo(45, 1)
  })
})

describe('bestNonOverlapping', () => {
  it('returns the fastest windows, exact length, never overlapping, in run order', () => {
    // 300 m steady at 4 m/s, then three 100 m efforts at 8, 7 and 9 m/s separated by easy running.
    const run = syntheticRun([
      { seconds: 75, speed: 4 },
      { seconds: 12.5, speed: 8 },
      { seconds: 20, speed: 3 },
      { seconds: 100 / 7, speed: 7 },
      { seconds: 20, speed: 3 },
      { seconds: 100 / 9, speed: 9 },
      { seconds: 30, speed: 4 },
    ])
    const s = seriesOf(run)
    const { segments } = bestNonOverlapping(s, 100, 3)
    expect(segments).toHaveLength(3)
    for (const seg of segments) expect(seg.distanceM).toBe(100)
    for (let i = 1; i < segments.length; i++) {
      expect(segments[i].startM - segments[i - 1].startM).toBeGreaterThanOrEqual(100)
    }
    const times = segments.map((x) => x.durationS)
    // fastest effort is the 9 m/s one (11.1 s), then 8 m/s (12.5 s), then 7 m/s (14.3 s)
    expect([...times].sort((a, b) => a - b).map((x) => +x.toFixed(1))).toEqual([11.1, 12.5, 14.3])
    // returned in run order: 8, 7, 9 m/s
    expect(times.map((x) => +x.toFixed(1))).toEqual([12.5, 14.3, 11.1])
  })

  it('returns fewer segments than requested when the run has no room, instead of overlapping', () => {
    const s = seriesOf(syntheticRun([{ seconds: 70, speed: 5 }])) // 350 m
    const r = bestNonOverlapping(s, 100, 4)
    expect(r.requested).toBe(4)
    expect(r.segments).toHaveLength(3)
  })
})

describe('detectIntervals', () => {
  it('finds 2 sets of 4 reps with the rests between them', () => {
    const s = seriesOf(twoByFourByHundred())
    const d = detectIntervals(s, 100)
    expect(d.detected).toBe(true)
    if (!d.detected) return
    expect(d.setCount).toBe(2)
    expect(d.repsPerSet).toEqual([4, 4])
    expect(d.reps).toHaveLength(8)
    for (const r of d.reps) {
      expect(r.exactLength).toBe(true)
      expect(r.stats.distanceM).toBe(100)
      expect(r.stats.durationS).toBeCloseTo(15, 0)
    }
    // short rests are about 30 s (walking, between the cut windows), the rest between sets about 180 s
    const short = d.reps.filter((r) => r.rep < 4).map((r) => r.restAfter!.durationS)
    for (const x of short) expect(x).toBeGreaterThan(27)
    for (const x of short) expect(x).toBeLessThan(36)
    const between = d.reps.find((r) => r.set === 1 && r.rep === 4)!.restAfter!
    expect(between.durationS).toBeGreaterThan(175)
    expect(between.durationS).toBeLessThan(190)
    expect(d.reps[7].restAfter).toBeNull()
    expect(d.before).not.toBeNull()
    expect(d.after).not.toBeNull()
  })

  it('reports reps as measured when no target length is given', () => {
    const d = detectIntervals(seriesOf(twoByFourByHundred()))
    expect(d.detected).toBe(true)
    if (!d.detected) return
    expect(d.reps.every((r) => !r.exactLength)).toBe(true)
    // detected from speed, so within about 8% of the real 100 m
    for (const r of d.reps) expect(Math.abs(r.stats.distanceM - 100)).toBeLessThan(8)
  })

  it('finds no structure in a steady run', () => {
    const d = detectIntervals(seriesOf(syntheticRun([{ seconds: 600, speed: 3.3 }])))
    expect(d).toEqual({ detected: false, reason: 'no_speed_contrast' })
  })

  it('does not report a single hard effort as an interval session', () => {
    const d = detectIntervals(
      seriesOf(
        syntheticRun([
          { seconds: 100, speed: 2.5 },
          { seconds: 60, speed: 6 },
          { seconds: 100, speed: 2.5 },
        ])
      )
    )
    expect(d.detected).toBe(false)
  })
})
