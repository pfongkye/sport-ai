import { describe, it, expect } from 'vitest'
import { makeT } from '@/lib/i18n/translate'
import { asAnalystChart, compactForModel, encodeTableBlock, parseTableBlock, type AnalystChart } from './table-block'
import { fmtPaceValue, paceDomain } from './chart-math'
import { lapCompareTable, referenceCompareTable, segmentCompareTable, courseCompareTable, type FormatCtx } from './tables'
import { compareLaps, compareSegments, compareToReferenceLaps } from './compare'
import { compareOnCourse } from './course'
import { buildRunSeries } from './series'
import { syntheticRun } from './__fixtures__/synthetic-run'
import { E, N, routeRun } from './__fixtures__/route'
import type { SegmentStats } from './segments'

const en: FormatCtx = { t: makeT('en'), locale: 'en', units: 'metric' }
const run = (id: string, date: string, distanceM = 5000) => ({ id, startedAt: `${date}T08:00:00Z`, localDate: date, localTime: '08:00', distanceM, durationS: 1500, name: null })
const lap = (i: number, s: number, m = 1000) => ({ lapIndex: i, startTimeS: (i - 1) * 300, durationS: s, distanceM: m })

describe('comparison charts carry the same numbers as the tables', () => {
  it('lap by lap: one curve per run, a gap where a run has no such lap', () => {
    const runs = [{ ...run('a', '2026-12-13'), laps: [lap(1, 300), lap(2, 290), lap(3, 285)] }, { ...run('b', '2026-12-07'), laps: [lap(1, 310), lap(2, 305)] }]
    const cmp = compareLaps(runs)
    if (!cmp.comparable) throw new Error('comparable')
    const { chart } = lapCompareTable(cmp as never, runs, en)
    expect(chart).toEqual({
      version: 1, metric: 'pace', perUnit: 'km', xLabel: 'Lap', kind: 'line',
      categories: ['1', '2', '3'],
      series: [
        { key: 'r0', label: '2026-12-13', values: [300, 290, 285] },
        { key: 'r1', label: '2026-12-07', values: [310, 305, null] },
      ],
    })
  })

  it('fastest segment: one bar per run, in pace per mile for imperial units', () => {
    const seg = (d: number): SegmentStats => ({ startM: 0, endM: 1000, distanceM: 1000, startS: 0, endS: d, durationS: d, paceSPerKm: d, avgHrBpm: null, maxHrBpm: null, hrStartBpm: null, hrEndBpm: null, elevationDeltaM: null, avgCadence: null })
    const cmp = compareSegments([{ run: run('a', '2026-12-13'), segment: seg(250), reason: null }, { run: run('b', '2026-12-07'), segment: seg(260), reason: null }])
    const { chart } = segmentCompareTable(1000, cmp, { ...en, units: 'imperial' }, '')
    expect(chart).toMatchObject({ kind: 'bar', perUnit: 'mi', categories: ['2026-12-13', '2026-12-07'] })
    expect(chart!.series[0].values).toEqual([402.3, 418.4])
  })

  it('same distances: recorded pace and measured pace side by side, null past the end of the other run', () => {
    const laps = [lap(1, 240), lap(2, 90, 400), lap(3, 95, 400)]
    const s = buildRunSeries({ latlng: syntheticRun([{ seconds: 300, speed: 5 }]).latlng })! // 1500 m
    const cmp = compareToReferenceLaps(run('ref', '2026-12-13', 1800), laps, [{ run: run('o', '2026-12-06', 1500), series: s }])
    const { chart, rows } = referenceCompareTable(cmp, en)
    expect(chart!.categories).toEqual(['1', '2', '3'])
    expect(chart!.series.map((x) => x.label)).toEqual(['2026-12-13 (recorded)', '2026-12-06 (measured)'])
    expect(chart!.series[0].values).toEqual([240, 225, 237.5])
    expect(chart!.series[1].values).toEqual([200, 200, null])
    // the table says the same thing
    expect(rows[2].cells.p0).toBe('–')
  })

  it('same stretches by GPS: one category per lap, or per pass of a loop', () => {
    const today = buildRunSeries({ latlng: routeRun([{ ...E, m: 1000, speed: 4 }, { ...N, m: 400, speed: 4 }]) })!
    const laps = [lap(1, 250), { lapIndex: 2, startTimeS: 250, durationS: 100, distanceM: 400 }]
    const sunday = buildRunSeries({ latlng: routeRun([{ ...E, m: 1000, speed: 5 }, { ...N, m: 400, speed: 5 }]) })!
    const cmp = compareOnCourse({ run: run('t', '2026-12-13'), series: today, laps }, [{ run: run('s', '2026-12-07'), series: sunday }], [1, 2])
    const { chart } = courseCompareTable(cmp, en)
    expect(chart!.categories).toEqual(['1', '2'])
    expect(chart!.series[0].values).toEqual([250, 250])
    expect(chart!.series[1].values.map((v) => Math.round(v!))).toEqual([200, 200])
    expect(chart!.series[1].label).toBe('2026-12-07 (same road)')
  })
})

describe('chart validation and transport', () => {
  const good: AnalystChart = { version: 1, metric: 'pace', perUnit: 'km', xLabel: 'Lap', kind: 'bar', categories: ['1', '2'], series: [{ key: 'a', label: 'A', values: [300, null] }] }

  it('accepts a well-formed chart and rejects anything that cannot be drawn exactly', () => {
    expect(asAnalystChart(good)).toEqual(good)
    for (const bad of [
      null,
      { ...good, version: 2 },
      { ...good, kind: 'pie' },
      { ...good, perUnit: 'm' },
      { ...good, categories: [] },
      { ...good, series: [] },
      { ...good, series: [{ key: 'a', label: 'A', values: [300] }] },
      { ...good, series: [{ key: 'a', label: 'A', values: [300, -1] }] },
      { ...good, series: [{ key: 'a', label: 'A', values: [null, null] }] },
      { ...good, series: [{ key: 'a', label: 'A', values: [300, Infinity] }] },
    ]) expect(asAnalystChart(bad)).toBeNull()
  })

  it('travels inside the table block, and the coach still reads the table summary', () => {
    const table = { version: 1 as const, title: 'T', columns: [{ key: 'a', label: 'A' }], rows: [{ kind: 'normal' as const, cells: { a: '1' } }], chart: good }
    const block = encodeTableBlock(table)
    const json = new RegExp('```sportai-table\\n([\\s\\S]*?)\\n```').exec(block)![1]
    expect(parseTableBlock(json)?.chart).toEqual(good)
    expect(compactForModel(block).trim()).toBe('[Table shown to the athlete: T. A: 1]')
  })
})

describe('chart math', () => {
  const chart: AnalystChart = { version: 1, metric: 'pace', perUnit: 'km', xLabel: 'Lap', kind: 'line', categories: ['1', '2', '3', '4'], series: [{ key: 'a', label: 'A', values: [300, 250, null, 320] }, { key: 'b', label: 'B', values: [400, 260, 270, null] }] }

  it('formats paces as m:ss', () => {
    expect(fmtPaceValue(245)).toBe('4:05')
    expect(fmtPaceValue(299.6)).toBe('5:00')
  })

  it('fits the y axis to the visible runs and the zoomed range, with a margin', () => {
    expect(paceDomain(chart, new Set(['a', 'b']), 0, 3)).toEqual([240, 410])
    // hide B: its 400 no longer stretches the axis
    expect(paceDomain(chart, new Set(['a']), 0, 3)).toEqual([245, 325])
    // zoom on laps 2 to 3
    expect(paceDomain(chart, new Set(['a', 'b']), 1, 2)).toEqual([245, 275])
    // nothing visible in range
    expect(paceDomain(chart, new Set(['a']), 2, 2)).toBeNull()
  })
})
