import { describe, it, expect } from 'vitest'
import type { LapSplit } from '@/types/activity'
import { compareLaps, compareSegments, compareToReferenceLaps, referenceSegments } from './compare'
import { buildRunSeries } from './series'
import { syntheticRun } from './__fixtures__/synthetic-run'
import type { SegmentStats } from './segments'
import type { SearchableRun } from './search'

const run = (id: string, daysAgo: number, laps: LapSplit[] = []): SearchableRun & { laps: LapSplit[] } => ({
  id,
  startedAt: `2026-12-${String(12 - daysAgo).padStart(2, '0')}T08:00:00.000Z`,
  localDate: `2026-12-${String(12 - daysAgo).padStart(2, '0')}`,
  localTime: '08:00',
  distanceM: 5000,
  durationS: 1650,
  name: null,
  laps,
})
const seg = (durationS: number): SegmentStats => ({
  startM: 0, endM: 100, distanceM: 100, startS: 0, endS: durationS, durationS, paceSPerKm: durationS * 10,
  avgHrBpm: null, maxHrBpm: null, hrStartBpm: null, hrEndBpm: null, elevationDeltaM: null, avgCadence: null,
})
const lap = (lapIndex: number, durationS: number, distanceM = 1000): LapSplit => ({ lapIndex, startTimeS: (lapIndex - 1) * 330, durationS, distanceM })
const km = (...secs: number[]) => secs.map((s, i) => lap(i + 1, s))

describe('compareSegments', () => {
  it('computes the gap to the fastest run and keeps the order given', () => {
    const [a, b, c] = [run('a', 1), run('b', 3), run('c', 5)]
    const r = compareSegments([
      { run: a, segment: seg(14.5), reason: null },
      { run: b, segment: seg(13.2), reason: null },
      { run: c, segment: seg(15), reason: null },
    ])
    expect(r.rows.map((x) => [x.run.id, +x.gapS.toFixed(1)])).toEqual([['a', 1.3], ['b', 0], ['c', 1.8]])
    expect(r.best?.id).toBe('b')
    expect(r.notCompared).toEqual([])
  })

  it('lists runs it could not measure with the reason, never drops them silently', () => {
    const r = compareSegments([
      { run: run('a', 1), segment: seg(14), reason: null },
      { run: run('b', 2), segment: null, reason: 'too_short' },
      { run: run('c', 3), segment: null, reason: 'no_distance_data' },
      { run: run('d', 4), segment: seg(15), reason: null },
    ])
    expect(r.rows).toHaveLength(2)
    expect(r.notCompared.map((n) => [n.run.id, n.reason])).toEqual([['b', 'too_short'], ['c', 'no_distance_data']])
  })

  it('has no best run when nothing was measured', () => {
    expect(compareSegments([{ run: run('a', 1), segment: null, reason: 'too_short' }]).best).toBeNull()
  })
})

describe('compareLaps', () => {
  it('compares lap by lap with the watch lap numbers, a dash for a missing or partial lap, and the best lap of each run', () => {
    const a = run('a', 1, [...km(330, 322, 318, 325), lap(5, 50, 200)]) // partial lap 5
    const b = run('b', 4, km(335, 320, 318, 330, 328)) // five full laps
    const r = compareLaps([a, b])
    expect(r.comparable).toBe(true)
    if (!r.comparable) return
    expect(r.lapNumbers).toEqual([1, 2, 3, 4, 5])
    expect(r.paces.map((row) => row.map((p) => (p == null ? null : Math.round(p))))).toEqual([
      [330, 335], [322, 320], [318, 318], [325, 330], [null, 328],
    ])
    // the 3rd lap ties at 318 s: both runs' best is lap 3; the earlier lap wins a tie inside a run
    expect(r.bestLap.map((x) => x?.lapIndex)).toEqual([3, 3])
    expect(Math.round(r.lapLengthM)).toBe(1000)
  })

  it('refuses when a run has no recorded laps, and says which', () => {
    const r = compareLaps([run('a', 1, km(330, 322)), run('b', 2), run('c', 3, [lap(1, 1650, 5000)])])
    expect(r).toMatchObject({ comparable: false, reason: 'missing_laps' })
    expect(r.comparable === false && r.reason === 'missing_laps' && r.runs.map((x) => x.id)).toEqual(['b', 'c'])
  })

  it('refuses 1 km laps against mile laps instead of converting or guessing', () => {
    const miles = [lap(1, 520, 1609), lap(2, 510, 1609), lap(3, 515, 1609)]
    const r = compareLaps([run('a', 1, km(330, 322, 318)), run('b', 2, miles)])
    expect(r).toMatchObject({ comparable: false, reason: 'lap_length_differs' })
    expect(r.comparable === false && r.reason === 'lap_length_differs' && r.lapLengths.map((l) => Math.round(l.lapLengthM))).toEqual([1000, 1609])
  })

  it('accepts laps within the match margin of the distance table (1 km: 100 m) and refuses beyond', () => {
    const near = [lap(1, 340, 1050), lap(2, 335, 1050), lap(3, 338, 1050)]
    expect(compareLaps([run('a', 1, km(330, 322, 318)), run('b', 2, near)]).comparable).toBe(true)
    const far = [lap(1, 380, 1150), lap(2, 375, 1150), lap(3, 378, 1150)]
    expect(compareLaps([run('a', 1, km(330, 322, 318)), run('b', 2, far)]).comparable).toBe(false)
  })
})

const rlap = (lapIndex: number, durationS: number, distanceM: number, startTimeS = (lapIndex - 1) * 100): LapSplit => ({ lapIndex, startTimeS, durationS, distanceM })
const LAPS = [rlap(1, 240, 1000), rlap(2, 90, 400), rlap(3, 95, 400), rlap(4, 380, 1500)]

describe('referenceSegments', () => {
  it('places the recorded laps back to back by distance, whatever their lengths', () => {
    const segs = referenceSegments(LAPS)
    expect(segs.map((x) => [x.lapIndex, x.startM, x.endM])).toEqual([[1, 0, 1000], [2, 1000, 1400], [3, 1400, 1800], [4, 1800, 3300]])
    expect(segs[0].paceSPerKm).toBe(240)
    expect(Math.round(segs[1].paceSPerKm)).toBe(225)
  })

  it('follows the order the watch recorded them, skips laps with no time or distance, and keeps the watch lap numbers', () => {
    const segs = referenceSegments([rlap(3, 95, 400, 300), rlap(1, 240, 1000, 0), rlap(2, 0, 400, 100), rlap(4, 50, 0, 400)])
    expect(segs.map((x) => [x.lapIndex, x.startM, x.endM])).toEqual([[1, 0, 1000], [3, 1000, 1400]])
    expect(referenceSegments([])).toEqual([])
  })
})

describe('compareToReferenceLaps', () => {
  const ref = run('ref', 0)
  const seriesAt = (speed: number, seconds: number) => {
    const r = syntheticRun([{ seconds, speed, hr: 150 }])
    return buildRunSeries({ latlng: r.latlng, heartrate: r.heartrate })!
  }

  it('measures another run over the same distance ranges', () => {
    const other = run('o', 7)
    const cmp = compareToReferenceLaps(ref, LAPS, [{ run: other, series: seriesAt(4, 800) }]) // 4 m/s for 3200 m
    const times = cmp.others[0].measures.map((m) => (m ? Math.round(m.durationS) : null))
    // 1000 m = 250 s, 400 m = 100 s, 400 m = 100 s, last lap needs 3300 m but the run has 3200 m
    expect(times).toEqual([250, 100, 100, null])
    expect(cmp.others[0].measures[0]?.distanceM).toBe(1000)
    expect(cmp.others[0].measures[1]?.startM).toBe(1000)
    expect(cmp.others[0].coveredM).toBeCloseTo(3200, 0)
    expect(cmp.notCompared).toEqual([])
  })

  it('names a run with no distance data instead of dropping it, and reports the distance drift', () => {
    const drifting = { ...run('d', 3), distanceM: 3000 }
    const cmp = compareToReferenceLaps(ref, LAPS, [
      { run: drifting, series: seriesAt(4, 800) },
      { run: run('n', 5), series: null },
    ])
    expect(cmp.notCompared.map((n) => [n.run.id, n.reason])).toEqual([['n', 'no_distance_data']])
    expect(cmp.others[0].driftPct).toBeCloseTo(6.7, 1)
  })

  it('has no drift figure when the reported distance is missing', () => {
    const noDistance = { ...run('x', 2), distanceM: null }
    expect(compareToReferenceLaps(ref, LAPS, [{ run: noDistance, series: seriesAt(4, 800) }]).others[0].driftPct).toBeNull()
  })
})
