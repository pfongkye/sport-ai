import { describe, it, expect } from 'vitest'
import type { RunRecord } from '@/lib/ai/analyst/load'
import { buildRunSeries } from '@/lib/ai/analyst/series'
import { syntheticRun } from '@/lib/ai/analyst/__fixtures__/synthetic-run'
import { buildComparison, climbM } from './build'

function series(speed: number, seconds: number, hr = 150) {
  const r = syntheticRun([{ seconds, speed, hr }])
  return buildRunSeries({ latlng: r.latlng, heartrate: r.heartrate, altitude: r.altitude })!
}

const rec = (id: string, date: string, distanceM: number, durationS: number, laps: RunRecord['laps'] = []): RunRecord => ({
  id,
  startedAt: `${date}T08:00:00.000Z`,
  localDate: date,
  localTime: '08:00',
  distanceM,
  durationS,
  avgHrBpm: 150,
  name: null,
  laps,
})
const lap = (n: number, durationS: number, distanceM = 1000) => ({ lapIndex: n, startTimeS: (n - 1) * 300, durationS, distanceM })

const opts = { units: 'metric' as const, locale: 'en' as const }
// 5 m/s = 200 s/km and 4 m/s = 250 s/km, both over 3 km.
const fast = () => ({ run: rec('a', '2026-05-01', 3000, 600), series: series(5, 600) })
const slow = () => ({ run: rec('b', '2026-05-08', 3000, 750), series: series(4, 750, 160) })

describe('buildComparison', () => {
  it('measures per-km splits of each run', () => {
    const p = buildComparison([fast(), slow()], opts)
    expect(p.splits?.rows.map((r) => [r.cells.index, r.cells.r0, r.cells.r1])).toEqual([
      ['1', '3:20 /km', '4:10 /km'],
      ['2', '3:20 /km', '4:10 /km'],
      ['3', '3:20 /km', '4:10 /km'],
    ])
    expect(p.splits?.chart?.kind).toBe('line')
    expect(p.splits?.chart?.series.map((s) => s.values[0])).toEqual([200, 250])
  })

  it('splits by mile for imperial athletes', () => {
    const p = buildComparison([fast(), slow()], { ...opts, units: 'imperial' })
    expect(p.splits?.rows[0].cells.r0).toBe('5:22 /mi')
    expect(p.splits?.chart?.perUnit).toBe('mi')
    expect(p.curves?.unit).toBe('mi')
  })

  it('summary keeps the reference first and gives the pace gap as run minus reference', () => {
    const p = buildComparison([fast(), slow()], opts)
    expect(p.summary.rows.map((r) => r.kind)).toEqual(['work', 'normal'])
    expect(p.summary.rows[0].cells.paceDelta).toBe('–')
    expect(p.summary.rows[1].cells.paceDelta).toBe('+50 s /km')
    expect(p.summary.rows[1].cells.hr).toBe('150 / 160')
    const swapped = buildComparison([slow(), fast()], opts)
    expect(swapped.summary.rows[1].cells.paceDelta).toBe('−50 s /km')
    expect(p.runs.map((r) => [r.id, r.isReference])).toEqual([['a', true], ['b', false]])
  })

  it('lists a run without GPS or pace in notCompared and still shows it in the summary', () => {
    const p = buildComparison([fast(), slow(), { run: rec('c', '2026-05-09', 5000, 1500), series: null }], opts)
    expect(p.notCompared.map((n) => [n.id, n.reason])).toEqual([['c', 'no_distance_data']])
    expect(p.notCompared[0].message).toContain('no GPS or pace data')
    expect(p.summary.rows).toHaveLength(3)
    expect(p.summary.rows[2].cells.climb).toBe('–')
    expect(p.splits?.columns).toHaveLength(3)
    expect(p.curves?.runIds).toEqual(['a', 'b'])
  })

  it('has no splits, fastest or curves with fewer than two tracks', () => {
    const p = buildComparison([fast(), { run: rec('c', '2026-05-09', 5000, 1500), series: null }], opts)
    expect(p.splits).toBeNull()
    expect(p.fastest).toEqual([])
    expect(p.curves).toBeNull()
  })

  it('curves: gap is 0 at the start and for the reference, plus means slower', () => {
    const c = buildComparison([fast(), slow()], opts).curves!
    expect(c.keys).toEqual(['s0', 's1'])
    expect(c.distance[0]).toBe(0)
    expect(c.gapS[0].every((v) => v === 0)).toBe(true)
    expect(c.gapS[1][0]).toBe(0)
    // 1 km in: 250 s against 200 s.
    const i = c.distance.findIndex((d) => d === 1)
    expect(c.gapS[1][i]).toBe(50)
    expect(c.pace[0][i]).toBe(200)
    expect(c.pace[1][i]).toBe(250)
    expect(c.hr[1][i]).toBe(160)
    expect(c.distance.length).toBeLessThanOrEqual(401)
  })

  it('curves: a shorter run has null after it stopped', () => {
    const shortRun = { run: rec('b', '2026-05-08', 1000, 250), series: series(4, 250) }
    const c = buildComparison([fast(), shortRun], opts).curves!
    expect(c.gapS[1].at(-1)).toBeNull()
    expect(c.pace[1].at(-1)).toBeNull()
    expect(c.pace[0].at(-1)).not.toBeNull()
  })

  it('curves: without a track on the reference, the gap starts from the first run with one', () => {
    const noTrack = { run: rec('z', '2026-05-01', 3000, 600), series: null }
    const c = buildComparison([noTrack, fast(), slow()], opts).curves!
    expect(c.runIds).toEqual(['a', 'b'])
    expect(c.gapS[0][0]).toBe(0)
    expect(c.gapS[0].every((v) => v === 0)).toBe(true)
  })

  it('curves use a coarser step on long runs (at most ~400 points)', () => {
    const long = { run: rec('a', '2026-05-01', 60000, 12000), series: series(5, 12000) }
    const c = buildComparison([long, { ...long, run: rec('b', '2026-05-02', 60000, 12000) }], opts).curves!
    expect(c.stepM).toBeGreaterThan(50)
    expect(c.distance.length).toBeLessThanOrEqual(401)
  })

  it('fastest: only lengths every run covers, gap against the fastest', () => {
    const p = buildComparison([fast(), slow()], opts)
    expect(p.fastest.map((f) => f.lengthM)).toEqual([400, 1000, 1609])
    const t = p.fastest[1].table
    expect(t.rows.map((r) => r.cells.gap)).toEqual(['–', '+50.0 s'])
    expect(t.chart?.kind).toBe('bar')
  })

  it('laps: null when lap lengths differ, a table when they match', () => {
    const km5 = [lap(1, 200), lap(2, 200), lap(3, 200)]
    const mi = [lap(1, 320, 1609), lap(2, 320, 1609)]
    const a = { ...fast(), run: rec('a', '2026-05-01', 3000, 600, km5) }
    const b = { ...slow(), run: rec('b', '2026-05-08', 3000, 750, mi) }
    expect(buildComparison([a, b], opts).laps).toBeNull()
    const b2 = { ...slow(), run: rec('b', '2026-05-08', 3000, 750, [lap(1, 250), lap(2, 250), lap(3, 250)]) }
    const p = buildComparison([a, b2], opts)
    expect(p.laps?.rows[0].cells).toMatchObject({ index: '1', r0: '3:20 /km', r1: '4:10 /km' })
    expect(p.laps?.columns.map((c) => c.label)).toEqual(['Lap', '2026-05-01', '2026-05-08'])
    expect(p.laps?.chart?.series.map((s) => s.label)).toEqual(['2026-05-01', '2026-05-08'])
  })

  it('labels two runs of the same day with their time', () => {
    const b = { ...slow(), run: { ...slow().run, localDate: '2026-05-01', localTime: '18:30' } }
    expect(buildComparison([fast(), b], opts).runs.map((r) => r.label)).toEqual(['2026-05-01 08:00', '2026-05-01 18:30'])
  })

  it('speaks French', () => {
    const p = buildComparison([fast(), slow()], { ...opts, locale: 'fr' })
    expect(p.summary.title).toBe('Sorties côte à côte')
  })
})

describe('climbM', () => {
  it('counts rises of at least 3 m and ignores noise', () => {
    const alt = (...v: number[]) => v.map((x) => ({ v: x }))
    expect(climbM(alt(100, 101, 100, 102, 101, 100))).toBe(0)
    expect(climbM(alt(100, 110, 100, 105))).toBe(15)
    expect(climbM(alt(110, 100, 120))).toBe(20)
    expect(climbM(alt(100))).toBeNull()
  })
})
