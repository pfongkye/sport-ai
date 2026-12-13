import { describe, it, expect } from 'vitest'
import { makeT } from '@/lib/i18n/translate'
import { buildRunSeries } from './series'
import { detectIntervals } from './intervals'
import { bestNonOverlapping } from './segments'
import { bestSegmentsTable, candidatesTable, lapCompareTable, referenceCompareTable, segmentCompareTable, fmtClock, fmtDistance, fmtPace, fmtSeconds, intervalsTable, lapsTable, type FormatCtx } from './tables'
import { asAnalystTable, encodeTableBlock, parseTableBlock, TABLE_FENCE } from './table-block'
import { textWithTablesStream } from './stream'
import { twoByFourByHundred } from './__fixtures__/synthetic-run'
import { compareLaps, compareSegments, compareToReferenceLaps } from './compare'
import { syntheticRun } from './__fixtures__/synthetic-run'
import type { SegmentStats } from './segments'

const ctxEn: FormatCtx = { t: makeT('en'), locale: 'en', units: 'metric' }
const ctxFr: FormatCtx = { t: makeT('fr'), locale: 'fr', units: 'metric' }
const run = { date: '2026-10-06', distanceM: 5020 }

function intervalTable(ctx = ctxEn) {
  const r = twoByFourByHundred()
  const s = buildRunSeries({ latlng: r.latlng, heartrate: r.heartrate, altitude: r.altitude })!
  const d = detectIntervals(s, 100)
  if (!d.detected) throw new Error('expected intervals')
  return intervalsTable(d, 100, run, ctx, 'src')
}

describe('formatting', () => {
  it('formats times, pace, distance and clock', () => {
    expect(fmtSeconds(17.44, 'en')).toBe('17.4 s')
    expect(fmtSeconds(17.44, 'fr')).toBe('17,4 s')
    expect(fmtSeconds(65.3, 'en')).toBe('1:05.3')
    expect(fmtPace(185.4, 'metric')).toBe('3:05 /km')
    expect(fmtPace(185.4, 'imperial')).toBe('4:58 /mi')
    expect(fmtPace(null, 'metric')).toBe('–')
    expect(fmtDistance(100, ctxEn)).toBe('100 m')
    expect(fmtDistance(103.4, ctxEn)).toBe('103.4 m')
    expect(fmtDistance(5020, ctxFr)).toBe('5,02 km')
    expect(fmtSeconds(11565, 'en')).toBe('3:12:45')
    expect(fmtSeconds(3599.4, 'en')).toBe('59:59.4')
    expect(fmtClock(754)).toBe('12:34')
    expect(fmtClock(3725)).toBe('1:02:05')
  })
})

describe('interval table', () => {
  it('has a header row per set, a row per rep and a rest row between reps', () => {
    const table = intervalTable()
    const kinds = table.rows.map((r) => r.kind)
    // set, (work, rest) x3, work, then the rest between sets, set, (work, rest) x3, work
    expect(kinds.filter((k) => k === 'set')).toHaveLength(2)
    expect(kinds.filter((k) => k === 'work')).toHaveLength(8)
    expect(kinds.filter((k) => k === 'rest')).toHaveLength(7)
    expect(table.rows[0]).toEqual({ kind: 'set', cells: { index: 'Set 1' } })
    expect(table.rows[1].cells.index).toBe('1.1')
    expect(table.rows[1].cells.distance).toBe('100 m')
    expect(table.rows[1].cells.time).toMatch(/^1[45]\.\d s$/)
    const restRow = table.rows[2]
    expect(restRow.kind).toBe('rest')
    expect(restRow.cells.index).toBe('Rest')
    expect(restRow.cells.hr).toMatch(/^\d+ to \d+$/)
    expect(table.footnotes?.join(' ')).toContain('exactly 100 m')
  })

  it('uses French labels and decimal commas', () => {
    const table = intervalTable(ctxFr)
    expect(table.rows[0].cells.index).toBe('Série 1')
    expect(table.rows[2].cells.index).toBe('Récup.')
    expect(table.rows[1].cells.time).toMatch(/,\d s$/)
  })
})

describe('best segments table', () => {
  it('adds an average row and says when fewer segments fit', () => {
    const r = twoByFourByHundred()
    const s = buildRunSeries({ latlng: r.latlng, heartrate: r.heartrate })!
    const best = bestNonOverlapping(s, 100, 4)
    const table = bestSegmentsTable(100, 4, best.segments, run, ctxEn, 'src')
    expect(table.rows).toHaveLength(5)
    expect(table.rows[4].kind).toBe('summary')
    expect(table.title).toBe('Fastest 4 × 100 m, no overlap')
    expect(table.footnotes?.some((n) => n.startsWith('Only'))).toBe(false)

    const short = bestSegmentsTable(100, 4, best.segments.slice(0, 2), run, ctxEn, 'src')
    expect(short.footnotes?.[0]).toBe('Only 2 of 4 non-overlapping segments fit in this run.')
  })
})

describe('laps table', () => {
  it('shows recorded values as given', () => {
    const table = lapsTable(
      [{ lapIndex: 1, startTimeS: 0, durationS: 300, distanceM: 1000, avgPaceSPerKm: 300, avgHrBpm: 150, maxHrBpm: 160 }],
      run,
      ctxEn
    )
    expect(table.rows[0].cells).toMatchObject({ index: '1', distance: '1.00 km', time: '5:00', pace: '5:00 /km', hr: '150 / 160', cadence: '–' })
  })
})

describe('candidates table', () => {
  const runs = [
    { id: 'a', startedAt: '2026-12-08T08:00:00Z', localDate: '2026-12-08', localTime: '09:00', distanceM: 9500, durationS: 3135, name: null },
    { id: 'b', startedAt: '2026-11-12T08:00:00Z', localDate: '2026-11-12', localTime: '08:30', distanceM: 42300, durationS: 12600, name: 'Marathon de Paris' },
  ]
  it('numbers the runs, shows date and start time, long durations as h:mm:ss, and a dash for the missing name', () => {
    const t = candidatesTable('Which?', runs, ctxEn, ['Pick one'])
    expect(t.rows.map((r) => r.cells)).toEqual([
      { index: '1', when: '2026-12-08 09:00', distance: '9.50 km', time: '52:15', pace: '5:30 /km', name: '–' },
      { index: '2', when: '2026-11-12 08:30', distance: '42.30 km', time: '3:30:00', pace: '4:58 /km', name: 'Marathon de Paris' },
    ])
    expect(asAnalystTable(t)).not.toBeNull()
  })
  it('is translated', () => {
    const t = candidatesTable(ctxFr.t('analyst.title.candidates'), runs, ctxFr, [ctxFr.t('analyst.note.choose')])
    expect(t.title).toBe('Quelle sortie voulez-vous dire ?')
    expect(t.columns.find((c) => c.key === 'name')?.label).toBe('Nom')
    expect(t.rows[0].cells.distance).toBe('9,50 km')
  })
})

describe('comparison tables', () => {
  const r = (id: string, date: string, time = '08:00', distanceM = 10000) => ({ id, startedAt: `${date}T${time}:00Z`, localDate: date, localTime: time, distanceM, durationS: 3300, name: null })
  const seg = (durationS: number): SegmentStats => ({
    startM: 2400, endM: 2500, distanceM: 100, startS: 754, endS: 754 + durationS, durationS, paceSPerKm: durationS * 10,
    avgHrBpm: 171, maxHrBpm: 175, hrStartBpm: null, hrEndBpm: null, elevationDeltaM: null, avgCadence: null,
  })

  it('segment comparison: best row flagged, gaps with the locale decimal, left-out runs named in the footnotes', () => {
    const cmp = compareSegments([
      { run: r('a', '2026-12-08'), segment: seg(13.2), reason: null },
      { run: r('b', '2026-11-20'), segment: seg(14.5), reason: null },
      { run: r('c', '2026-11-02', '08:00', 80), segment: null, reason: 'too_short' },
      { run: r('d', '2026-10-01'), segment: null, reason: 'no_distance_data' },
    ])
    const en = segmentCompareTable(100, cmp, ctxEn, 'GPS')
    expect(en.rows.map((x) => [x.kind, x.cells.run, x.cells.time, x.cells.gap, x.cells.runLength])).toEqual([
      ['work', '2026-12-08', '13.2 s', '–', '10.00 km'],
      ['normal', '2026-11-20', '14.5 s', '+1.3 s', '10.00 km'],
    ])
    expect(en.columns.map((c) => c.key).slice(0, 4)).toEqual(['index', 'run', 'time', 'gap'])
    expect(en.footnotes).toContain('2026-11-02 · 80 m: run shorter than 100 m, not compared.')
    expect(en.footnotes).toContain('2026-10-01 · 10.00 km: no GPS or pace data, not compared.')
    const fr = segmentCompareTable(100, cmp, ctxFr, 'GPS')
    expect(fr.title).toBe('Les 100 m les plus rapides de chaque sortie')
    expect(fr.rows[1].cells.gap).toBe('+1,3 s')
    expect(fr.columns.find((c) => c.key === 'gap')?.label).toBe('Écart au meilleur')
  })

  it('names runs with their start time only when two runs share a date', () => {
    const cmp = compareSegments([
      { run: r('a', '2026-12-08', '07:00'), segment: seg(13), reason: null },
      { run: r('b', '2026-12-08', '18:30'), segment: seg(14), reason: null },
    ])
    expect(segmentCompareTable(100, cmp, ctxEn, '').rows.map((x) => x.cells.run)).toEqual(['2026-12-08 07:00', '2026-12-08 18:30'])
  })

  it('lap comparison: lap numbers down, runs across, a dash for a lap a run lacks, and a best lap row', () => {
    const lap = (i: number, s: number) => ({ lapIndex: i, startTimeS: i * 330, durationS: s, distanceM: 1000 })
    const runs = [
      { ...r('a', '2026-12-08'), laps: [lap(1, 330), lap(2, 322), lap(3, 318)] },
      { ...r('b', '2026-11-20'), laps: [lap(1, 335), lap(2, 320), lap(3, 318), lap(4, 330)] },
    ]
    const cmp = compareLaps(runs)
    if (!cmp.comparable) throw new Error('expected comparable')
    const t = lapCompareTable(cmp as never, runs, { ...ctxEn, units: 'imperial' })
    expect(t.columns.map((c) => c.label)).toEqual(['Lap', '2026-12-08', '2026-11-20'])
    expect(t.rows[3].cells).toMatchObject({ index: '4', r0: '–', r1: '8:51 /mi' })
    expect(t.rows[4]).toMatchObject({ kind: 'summary', cells: { index: 'Best lap', r0: '8:32 /mi · 3' } })
    expect(asAnalystTable(t)).not.toBeNull()
  })
})

describe('reference laps table', () => {
  const run = (id: string, date: string, distanceM: number) => ({ id, startedAt: `${date}T08:00:00Z`, localDate: date, localTime: '08:00', distanceM, durationS: 1500, name: null })
  const laps = [
    { lapIndex: 1, startTimeS: 0, durationS: 240, distanceM: 1000, avgPaceSPerKm: 240 },
    { lapIndex: 2, startTimeS: 240, durationS: 90, distanceM: 400, avgPaceSPerKm: 225 },
    { lapIndex: 3, startTimeS: 330, durationS: 95, distanceM: 400, avgPaceSPerKm: 238 },
  ]
  const series = (speed: number, seconds: number) => {
    const r = syntheticRun([{ seconds, speed }])
    return buildRunSeries({ latlng: r.latlng })!
  }
  const ref = run('ref', '2026-12-13', 1800)
  // 5 m/s: 1000 m in 200 s, 400 m in 80 s, 400 m in 80 s (faster than the recorded laps)
  const cmp = compareToReferenceLaps(ref, laps, [{ run: run('o', '2026-12-06', 1800), series: series(5, 400) }])

  it('shows the recorded pace next to the measured pace, with a signed gap and a total', () => {
    const t = referenceCompareTable(cmp, ctxEn)
    expect(t.title).toBe('Same segments as the recorded laps of 2026-12-13')
    expect(t.columns.map((c) => c.label)).toEqual(['#', 'km', '2026-12-13\n(recorded)', '2026-12-06\n(measured)', 'Gap'])
    expect(t.rows.map((r) => [r.kind, r.cells.index, r.cells.segment, r.cells.ref, r.cells.p0, r.cells.g0])).toEqual([
      ['normal', '1', '0.00–1.00', '4:00 /km', '3:20 /km', '−40.0 s'],
      ['normal', '2', '1.00–1.40', '3:45 /km', '3:20 /km', '−10.0 s'],
      ['normal', '3', '1.40–1.80', '3:58 /km', '3:20 /km', '−15.0 s'],
      ['summary', 'Total', '0.00–1.80', '3:56 /km', '3:20 /km', '−1:05.0'],
    ])
    expect(asAnalystTable(t)).not.toBeNull()
  })

  it('is translated, uses decimal commas, and follows imperial units', () => {
    const fr = referenceCompareTable(cmp, ctxFr)
    expect(fr.title).toBe('Mêmes segments que les tours enregistrés du 2026-12-13')
    expect(fr.rows[0].cells.segment).toBe('0,00–1,00')
    expect(fr.rows[0].cells.g0).toBe('−40,0 s')
    expect(fr.columns[2].label).toBe('2026-12-13\n(enregistré)')
    const mi = referenceCompareTable(cmp, { ...ctxEn, units: 'imperial' })
    expect(mi.rows[0].cells.segment).toBe('0.00–0.62')
    expect(mi.rows[0].cells.ref).toBe('6:26 /mi')
    expect(mi.columns[1].label).toBe('mi')
  })

  it('never sums a run that does not cover every segment, and says how far it reaches', () => {
    const short = compareToReferenceLaps(ref, laps, [{ run: { ...run('o', '2026-12-06', 3000), distanceM: 3000 }, series: series(5, 300) }]) // 1500 m
    const t = referenceCompareTable(short, ctxEn)
    expect(t.rows[1].cells).toMatchObject({ p0: '3:20 /km' })
    expect(t.rows[2].cells).toMatchObject({ p0: '–', g0: '–' })
    expect(t.rows[3].cells).toMatchObject({ index: 'Total', p0: '–', g0: '–' })
    expect(t.footnotes?.some((n) => n.includes('covers only 1.50 km, so 1 segment(s) could not be measured'))).toBe(true)
    expect(t.footnotes?.some((n) => n.includes('differs from the reported distance by 50.0 %'))).toBe(true)
  })

  it('names runs by date and start time when two share a date, and lists runs without data', () => {
    const same = compareToReferenceLaps({ ...ref, localTime: '07:00' }, laps, [
      { run: { ...run('o', '2026-12-13', 1800), localTime: '18:00' }, series: series(5, 400) },
      { run: run('n', '2026-11-01', 1800), series: null },
    ])
    const t = referenceCompareTable(same, ctxEn)
    expect(t.columns[2].label).toBe('2026-12-13 07:00\n(recorded)')
    expect(t.columns[3].label).toBe('2026-12-13 18:00\n(measured)')
    expect(t.footnotes?.some((n) => n.includes('no GPS or pace data, not compared'))).toBe(true)
  })

  it('has a gap column per other run when several runs are measured', () => {
    const two = compareToReferenceLaps(ref, laps, [
      { run: run('a', '2026-12-06', 1800), series: series(5, 400) },
      { run: run('b', '2026-11-29', 1800), series: series(4, 500) },
    ])
    expect(referenceCompareTable(two, ctxEn).columns.map((c) => c.label)).toEqual([
      '#', 'km', '2026-12-13\n(recorded)', '2026-12-06\n(measured)', 'Gap\n2026-12-06', '2026-11-29\n(measured)', 'Gap\n2026-11-29',
    ])
  })
})

describe('table block', () => {
  it('round-trips through the fenced block', () => {
    const table = intervalTable()
    const block = encodeTableBlock(table)
    expect(block).toContain('```' + TABLE_FENCE + '\n')
    const json = new RegExp('```' + TABLE_FENCE + '\\n([\\s\\S]*?)\\n```').exec(block)![1]
    expect(parseTableBlock(json)).toEqual(table)
  })

  it('rejects malformed tables', () => {
    expect(parseTableBlock('not json')).toBeNull()
    expect(parseTableBlock('{"version":2}')).toBeNull()
    expect(asAnalystTable({ version: 1, title: 'x', columns: [], rows: [] })).toBeNull()
    expect(asAnalystTable({ version: 1, title: 'x', columns: [{ key: 'a', label: 'A' }], rows: [{ kind: 'bogus', cells: {} }] })).toBeNull()
  })
})

describe('textWithTablesStream', () => {
  async function collect(chunks: unknown[]) {
    async function* gen() {
      for (const c of chunks) yield c as { type: string; payload?: { text?: string; result?: unknown; isError?: boolean } }
    }
    let out = ''
    for await (const piece of textWithTablesStream(gen())) out += piece
    return out
  }
  const table = { version: 1, title: 'T', columns: [{ key: 'a', label: 'A' }], rows: [{ kind: 'normal', cells: { a: '1' } }] }

  it('puts the table block between the text before and after the tool call', async () => {
    const out = await collect([
      { type: 'text-delta', payload: { text: 'Checking.' } },
      { type: 'tool-result', payload: { toolName: 'getBestSegments', result: { ok: true, table } } },
      { type: 'text-delta', payload: { text: 'Done.' } },
    ])
    expect(out.startsWith('Checking.')).toBe(true)
    expect(out.endsWith('Done.')).toBe(true)
    expect(out).toContain('```' + TABLE_FENCE)
    expect(out.indexOf('Checking.')).toBeLessThan(out.indexOf('```'))
    expect(out.indexOf('```')).toBeLessThan(out.indexOf('Done.'))
  })

  it('writes every table of a delegated answer (tables array), in order', async () => {
    const second = { ...table, title: 'T2' }
    const out = await collect([
      { type: 'tool-result', payload: { toolName: 'askRunAnalyst', result: { ok: true, answer: 'x', tables: [table, second, { version: 1 }] } } },
    ])
    expect(out.match(/```sportai-table/g)).toHaveLength(2)
    expect(out.indexOf('"title":"T"')).toBeLessThan(out.indexOf('"title":"T2"'))
  })

  it('ignores failed tools, results without a table and other chunk types', async () => {
    const out = await collect([
      { type: 'tool-result', payload: { result: { ok: false, message: 'x' } } },
      { type: 'tool-result', payload: { isError: true, result: { table } } },
      { type: 'tool-result', payload: { result: { table: { version: 1 } } } },
      { type: 'finish' },
    ])
    expect(out).toBe('')
  })
})
