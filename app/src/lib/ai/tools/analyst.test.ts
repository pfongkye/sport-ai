import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { syntheticRun, twoByFourByHundred } from '../analyst/__fixtures__/synthetic-run'
import { buildAnalystTools } from './analyst'
import { buildAnalystSystemPrompt } from '../prompts/analyst'

const EXPECTED = ['compareRuns', 'detectIntervals', 'findRuns', 'getBestSegments', 'getRecordedLaps', 'getRunOverview', 'getSplitsEvery', 'measureSegments', 'needsClarification', 'searchRuns']
const RUN_ID = '550e8400-e29b-41d4-a716-446655440000'
const OTHER_ID = '550e8400-e29b-41d4-a716-446655440001'
const laps = [
  { lapIndex: 1, startTimeS: 0, durationS: 300, distanceM: 1000, avgPaceSPerKm: 300 },
  { lapIndex: 2, startTimeS: 300, durationS: 290, distanceM: 1000, avgPaceSPerKm: 290 },
]

function setup(rawData: unknown = null, extraRuns: Record<string, unknown>[] = []) {
  const r = twoByFourByHundred()
  const db = makeFakeSupabase({
    tables: {
      activities: [
        { id: RUN_ID, user_id: 'u1', sport_type: 'run', started_at: '2026-10-06T08:00:00.000Z', distance_m: 645, duration_s: r.totalS, avg_hr_bpm: 150, raw_data: rawData },
        ...extraRuns,
      ],
      activity_streams: [
        { activity_id: RUN_ID, user_id: 'u1', stream_type: 'latlng', data: r.latlng },
        { activity_id: RUN_ID, user_id: 'u1', stream_type: 'heartrate', data: r.heartrate },
        { activity_id: RUN_ID, user_id: 'u1', stream_type: 'altitude', data: r.altitude },
      ],
    },
  })
  const tools = buildAnalystTools(db.client as unknown as SupabaseClient<Database>, 'u1', { locale: 'en', units: 'metric', timeZone: 'Europe/Paris' })
  return tools as unknown as Record<string, { id: string; inputSchema: { safeParse: (v: unknown) => { success: boolean }}; execute: (a: Record<string, unknown>) => Promise<Record<string, any>> }> // eslint-disable-line @typescript-eslint/no-explicit-any
}

describe('buildAnalystTools', () => {
  it('exposes the analyst tools with matching ids', () => {
    const tools = setup()
    expect(Object.keys(tools).sort()).toEqual(EXPECTED)
    for (const name of EXPECTED) expect(tools[name].id).toBe(name)
  })

  it('accepts a model payload that omits every nullable field (strict function calling)', () => {
    const tools = setup()
    expect(tools.getRunOverview.inputSchema.safeParse({}).success).toBe(true)
    expect(tools.getRecordedLaps.inputSchema.safeParse({}).success).toBe(true)
    expect(tools.findRuns.inputSchema.safeParse({}).success).toBe(true)
    expect(tools.getBestSegments.inputSchema.safeParse({ lengthM: 100 }).success).toBe(true)
    expect(tools.getBestSegments.inputSchema.safeParse({ lengthM: 100, count: 4, activityId: 'latest', date: null }).success).toBe(true)
    expect(tools.detectIntervals.inputSchema.safeParse({}).success).toBe(true)
    expect(tools.getSplitsEvery.inputSchema.safeParse({ stepM: 100 }).success).toBe(true)
  })

  it('getBestSegments returns 4 non-overlapping 100 m segments and a table', async () => {
    const r = await setup().getBestSegments.execute({ activityId: null, date: null, lengthM: 100, count: 4 })
    expect(r.ok).toBe(true)
    expect(r.source).toBe('derived_from_gps')
    expect(r.found).toBe(4)
    const starts = r.segments.map((s: { startM: number }) => s.startM)
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(100)
    expect(r.table.rows).toHaveLength(5)
  })

  it('clamps out-of-range arguments instead of failing', async () => {
    const r = await setup().getBestSegments.execute({ activityId: 'latest', date: null, lengthM: 5, count: 999 })
    expect(r.ok).toBe(true)
    expect(r.requested).toBe(20)
    expect(r.table.title).toContain('× 20 m')
  })

  it('finds the run by local date and refuses to guess between two runs on that day', async () => {
    const tools = setup(null, [
      { id: OTHER_ID, user_id: 'u1', sport_type: 'run', started_at: '2026-10-06T16:00:00.000Z', distance_m: 3000, duration_s: 900, avg_hr_bpm: 140, raw_data: null },
    ])
    const r = await tools.getRunOverview.execute({ activityId: null, date: '2026-10-06' })
    expect(r.ok).toBe(false)
    expect(r.error).toBe('ambiguous')
    expect(r.candidates).toHaveLength(2)
    const one = await tools.getRunOverview.execute({ activityId: RUN_ID, date: null })
    expect(one.ok).toBe(true)
    expect(one.distanceSource).toBe('gps')
    expect(one.hasHeartRate).toBe(true)
    expect(one.hasCadence).toBe(false)
    expect(one.recordedLapCount).toBe(0)
  })

  it('says so when a date has no run', async () => {
    const r = await setup().getBestSegments.execute({ activityId: null, date: '2026-01-01', lengthM: 100, count: 1 })
    expect(r).toMatchObject({ ok: false, error: 'no_run' })
  })

  it('getRecordedLaps returns stored laps untouched, and explains when there are none', async () => {
    const withLaps = await setup({ laps }).getRecordedLaps.execute({ activityId: null, date: null })
    expect(withLaps.ok).toBe(true)
    expect(withLaps.source).toBe('recorded_laps')
    expect(withLaps.table.rows.map((x: { cells: { pace: string } }) => x.cells.pace)).toEqual(['5:00 /km', '4:50 /km'])

    const none = await setup(null).getRecordedLaps.execute({ activityId: null, date: null })
    expect(none).toMatchObject({ ok: false, error: 'no_recorded_laps' })
    expect(none.message).toContain('re-importing')

    const single = await setup({ laps: laps.slice(0, 1) }).getRecordedLaps.execute({ activityId: null, date: null })
    expect(single.error).toBe('no_recorded_laps')
    expect(single.message).toContain('Only one lap')
  })

  it('getRunOverview flags recorded laps and the distance difference', async () => {
    const r = await setup({ laps }).getRunOverview.execute({ activityId: null, date: null })
    expect(r.recordedLapsUsable).toBe(true)
    expect(r.reportedDistanceM).toBe(645)
    expect(typeof r.distanceDifferencePct).toBe('number')
  })

  it('detectIntervals returns the sets, reps and rests', async () => {
    const r = await setup().detectIntervals.execute({ activityId: null, date: null, repLengthM: 100 })
    expect(r.ok).toBe(true)
    expect(r.setCount).toBe(2)
    expect(r.repsPerSet).toEqual([4, 4])
    expect(r.reps).toHaveLength(8)
    expect(r.reps[0].exactLength).toBe(true)
  })

  it('getSplitsEvery refuses to build an oversized table', async () => {
    const r = await setup().getSplitsEvery.execute({ activityId: null, date: null, stepM: 20, fromM: null, toM: null })
    expect(r.ok).toBe(true)
    // a 640 m run at 20 m is 33 rows
    expect(r.rowCount).toBeGreaterThan(30)
    const big = await setup().getSplitsEvery.execute({ activityId: null, date: null, stepM: 20, fromM: 0, toM: 99999999 })
    expect(big.ok).toBe(true) // toM is clamped to the run
  })

  it('measureSegments handles distances and times, and reports ranges outside the run', async () => {
    const tools = setup()
    const byM = await tools.measureSegments.execute({ activityId: null, date: null, unit: 'm', ranges: [{ start: 0, end: 100 }, { start: 5000, end: 6000 }] })
    expect(byM.ok).toBe(true)
    expect(byM.segments).toHaveLength(1)
    expect(byM.skippedOutOfRange).toEqual([{ start: 5000, end: 6000 }])
    const byS = await tools.measureSegments.execute({ activityId: null, date: null, unit: 's', ranges: [{ start: 120, end: 135 }] })
    expect(byS.segments[0].durationS).toBe(15)
    const none = await tools.measureSegments.execute({ activityId: null, date: null, unit: 'm', ranges: [{ start: 9000, end: 9100 }] })
    expect(none.error).toBe('out_of_range')
  })

  it('reports a run with no GPS and no pace as unmeasurable, without a table', async () => {
    const db = makeFakeSupabase({
      tables: {
        activities: [{ id: RUN_ID, user_id: 'u1', sport_type: 'run', started_at: '2026-10-06T08:00:00.000Z', distance_m: 5000, duration_s: 1500, avg_hr_bpm: 150, raw_data: null }],
        activity_streams: [{ activity_id: RUN_ID, user_id: 'u1', stream_type: 'heartrate', data: [{ t: 0, v: 100 }, { t: 1, v: 101 }] }],
      },
    })
    const tools = buildAnalystTools(db.client as unknown as SupabaseClient<Database>, 'u1', { locale: 'en', units: 'metric', timeZone: 'UTC' }) as unknown as ReturnType<typeof setup>
    const r = await tools.getBestSegments.execute({ activityId: null, date: null, lengthM: 100, count: 1 })
    expect(r).toMatchObject({ ok: false, error: 'no_distance_data' })
    expect(r.table).toBeUndefined()
  })

  it("never returns another athlete's run", async () => {
    const db = makeFakeSupabase({
      tables: { activities: [{ id: RUN_ID, user_id: 'someone-else', sport_type: 'run', started_at: '2026-10-06T08:00:00.000Z', distance_m: 5000, duration_s: 1500, avg_hr_bpm: 150, raw_data: null }] },
    })
    const tools = buildAnalystTools(db.client as unknown as SupabaseClient<Database>, 'u1', { locale: 'en', units: 'metric', timeZone: 'UTC' }) as unknown as ReturnType<typeof setup>
    const r = await tools.findRuns.execute({ limit: null })
    expect(r.ok).toBe(false)
  })
})

function runRow(id: string, startedAt: string, distanceKm: number, name: string | null = null) {
  return { id, user_id: 'u1', sport_type: 'run', started_at: startedAt, distance_m: distanceKm * 1000, duration_s: distanceKm * 330, avg_hr_bpm: 150, notes: name, raw_data: null }
}
function searchTools(rows: Record<string, unknown>[]) {
  const db = makeFakeSupabase({ tables: { activities: rows } })
  return buildAnalystTools(db.client as unknown as SupabaseClient<Database>, 'u1', { locale: 'en', units: 'metric', timeZone: 'Europe/Paris' }) as unknown as ReturnType<typeof setup>
}

const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((x, i) => `550e8400-e29b-41d4-a716-4466554400c${i}`)

/** Runs at constant speed on a straight line; `laps` goes to raw_data; `noStreams` leaves the run without GPS. */
function compareSetup(defs: { speed?: number; seconds?: number; laps?: unknown[]; noStreams?: boolean; day?: number }[]) {
  const activities: Record<string, unknown>[] = []
  const streams: Record<string, unknown>[] = []
  defs.forEach((d, i) => {
    const day = d.day ?? 10 - i
    activities.push({
      id: IDS[i], user_id: 'u1', sport_type: 'run', started_at: `2026-12-${String(day).padStart(2, '0')}T08:00:00.000Z`,
      distance_m: 5000, duration_s: 1500, avg_hr_bpm: 150, notes: null, raw_data: d.laps ? { laps: d.laps } : null,
    })
    if (!d.noStreams) {
      const r = syntheticRun([{ seconds: d.seconds ?? 120, speed: d.speed ?? 5, hr: 150 }])
      streams.push({ activity_id: IDS[i], user_id: 'u1', stream_type: 'latlng', data: r.latlng })
      streams.push({ activity_id: IDS[i], user_id: 'u1', stream_type: 'heartrate', data: r.heartrate })
    }
  })
  const db = makeFakeSupabase({ tables: { activities, activity_streams: streams } })
  return buildAnalystTools(db.client as unknown as SupabaseClient<Database>, 'u1', { locale: 'en', units: 'metric', timeZone: 'UTC' }) as unknown as ReturnType<typeof setup>
}
const kmLaps = (...secs: number[]) => secs.map((s, i) => ({ lapIndex: i + 1, startTimeS: i * 330, durationS: s, distanceM: 1000 }))

describe('compareRuns', () => {
  it('compares the fastest 100 m of two runs with the gap to the best', async () => {
    const r = await compareSetup([{ speed: 5 }, { speed: 4 }]).compareRuns.execute({ activityIds: [IDS[0], IDS[1]], by: 'fastest_segment', lengthM: 100 })
    expect(r).toMatchObject({ ok: true, by: 'fastest_segment', lengthM: 100, fastestRun: IDS[0] })
    expect(r.results.map((x: { durationS: number; gapToBestS: number }) => [x.durationS, x.gapToBestS])).toEqual([[20, 0], [25, 5]])
    expect(r.table.title).toBe('Fastest 100 m in each run')
    expect(r.table.rows.map((x: { kind: string; cells: { gap: string; time: string } }) => [x.kind, x.cells.time, x.cells.gap])).toEqual([['work', '20.0 s', '–'], ['normal', '25.0 s', '+5.0 s']])
    expect(r.notCompared).toEqual([])
  })

  it('says which runs it left out and why, in the data and in the table footnotes', async () => {
    const r = await compareSetup([{ speed: 5 }, { speed: 4 }, { seconds: 10, speed: 5 }, { noStreams: true }]).compareRuns.execute({
      activityIds: IDS.slice(0, 4), by: 'fastest_segment', lengthM: 100,
    })
    expect(r.ok).toBe(true)
    expect(r.results).toHaveLength(2)
    expect(r.notCompared.map((x: { reason: string }) => x.reason)).toEqual(['too_short', 'no_distance_data'])
    const notes = r.table.footnotes.join(' | ')
    expect(notes).toContain('run shorter than 100 m, not compared')
    expect(notes).toContain('no GPS or pace data, not compared')
  })

  it('refuses when fewer than 2 runs can be measured, with no table', async () => {
    const r = await compareSetup([{ seconds: 10 }, { noStreams: true }, { speed: 5 }]).compareRuns.execute({ activityIds: IDS.slice(0, 3), by: 'fastest_segment', lengthM: 100 })
    expect(r).toMatchObject({ ok: false, error: 'not_enough_comparable_runs' })
    expect(r.message).toContain('Not compared')
    expect(r.table).toBeUndefined()
  })

  it('refuses instead of guessing: runs, ids, comparison and length', async () => {
    const t = compareSetup([{}, {}])
    const ex = (a: Record<string, unknown>) => t.compareRuns.execute({ activityIds: null, by: 'fastest_segment', lengthM: 100, ...a })
    expect(await ex({ activityIds: [IDS[0]] })).toMatchObject({ error: 'need_two_runs' })
    expect(await ex({ activityIds: [IDS[0], IDS[0]] })).toMatchObject({ error: 'need_two_runs' })
    expect(await ex({ activityIds: IDS.slice(0, 7) })).toMatchObject({ error: 'too_many_runs' })
    expect(await ex({ activityIds: [IDS[0], 'latest'] })).toMatchObject({ error: 'invalid_run_ids' })
    const nf = await ex({ activityIds: [IDS[0], IDS[5]] })
    expect(nf).toMatchObject({ ok: false, error: 'run_not_found' })
    expect(nf.message).toContain(IDS[5])
    expect(nf.message).toContain('Nothing was compared')
    expect(await ex({ activityIds: [IDS[0], IDS[1]], by: 'vibes' })).toMatchObject({ error: 'invalid_comparison' })
    expect(await ex({ activityIds: [IDS[0], IDS[1]], lengthM: null })).toMatchObject({ error: 'length_required' })
    // an out-of-range length is refused, not clamped to something else
    expect(await ex({ activityIds: [IDS[0], IDS[1]], lengthM: 5 })).toMatchObject({ error: 'length_required' })
    expect(await ex({ activityIds: [IDS[0], IDS[1]], lengthM: 9000 })).toMatchObject({ error: 'length_required' })
  })

  it('compares recorded laps lap by lap, latest run first', async () => {
    const t = compareSetup([{ laps: kmLaps(330, 322, 318) }, { laps: kmLaps(335, 320, 318, 330) }])
    const r = await t.compareRuns.execute({ activityIds: [IDS[1], IDS[0]], by: 'laps', lengthM: null })
    expect(r).toMatchObject({ ok: true, by: 'laps', lapLengthM: 1000 })
    expect(r.runs.map((x: { activityId: string }) => x.activityId)).toEqual([IDS[0], IDS[1]])
    expect(r.table.columns.map((c: { label: string }) => c.label)).toEqual(['Lap', '2026-12-10', '2026-12-09'])
    expect(r.table.rows.map((x: { cells: Record<string, string> }) => [x.cells.index, x.cells.r0, x.cells.r1])).toEqual([
      ['1', '5:30 /km', '5:35 /km'],
      ['2', '5:22 /km', '5:20 /km'],
      ['3', '5:18 /km', '5:18 /km'],
      ['4', '–', '5:30 /km'],
      ['Best lap', '5:18 /km · 3', '5:18 /km · 3'],
    ])
  })

  const recorded = [
    { lapIndex: 1, startTimeS: 0, durationS: 240, distanceM: 1000 },
    { lapIndex: 2, startTimeS: 240, durationS: 90, distanceM: 400 },
    { lapIndex: 3, startTimeS: 330, durationS: 95, distanceM: 400 },
    { lapIndex: 4, startTimeS: 425, durationS: 380, distanceM: 1500 },
  ]
  const lapsOf = (ids: string[], extra: Record<string, unknown> = {}) => ({ activityIds: ids, by: 'laps', lengthM: null, ...extra })
  /** The PR #48 behaviour, now an explicit option. */
  const byDistance = (ids: string[], extra: Record<string, unknown> = {}) => lapsOf(ids, { matchBy: 'distance', ...extra })

  it("compares today's recorded laps with the same distances of a run that has none (not fixed 1 km splits)", async () => {
    // run 0: recorded laps of 1000, 400, 400 and 1500 m. run 1: no laps, 4 m/s for 800 s (3200 m) on its GPS track.
    const t = compareSetup([{ laps: recorded, day: 13 }, { speed: 4, seconds: 800, day: 6 }])
    const r = await t.compareRuns.execute(byDistance([IDS[1], IDS[0]]))
    expect(r).toMatchObject({ ok: true, by: 'laps', mode: 'same_distance_from_start', referenceActivityId: IDS[0], segmentCount: 4 })
    expect(r.table.title).toBe('Same segments as the recorded laps of 2026-12-13')
    expect(r.table.columns.map((c: { label: string }) => c.label)).toEqual(['#', 'km', '2026-12-13\n(recorded)', '2026-12-06\n(measured)', 'Gap'])
    expect(r.table.rows.map((x: { cells: Record<string, string> }) => [x.cells.index, x.cells.segment, x.cells.ref, x.cells.p0, x.cells.g0])).toEqual([
      ['1', '0.00–1.00', '4:00 /km', '4:10 /km', '+10.0 s'],
      ['2', '1.00–1.40', '3:45 /km', '4:10 /km', '+10.0 s'],
      ['3', '1.40–1.80', '3:58 /km', '4:10 /km', '+5.0 s'],
      ['4', '1.80–3.30', '4:13 /km', '–', '–'],
      ['Total', '0.00–3.30', '4:04 /km', '–', '–'],
    ])
    expect(r.segments[1].others[0]).toMatchObject({ timeS: 100, gapS: 10 })
    expect(r.segments[3].others[0]).toMatchObject({ timeS: null, gapS: null })
    const notes = r.table.footnotes.join(' | ')
    expect(notes).toContain('recorded laps of 2026-12-13')
    expect(notes).toContain('covers only 3.20 km, so 1 segment(s) could not be measured')
    expect(notes).toContain('differs from the reported distance')
  })

  it('uses the run that has laps as the reference whatever the order of the ids, or the one asked for', async () => {
    const t = compareSetup([{ laps: recorded, day: 13 }, { speed: 4, seconds: 800, day: 6 }])
    expect((await t.compareRuns.execute(byDistance([IDS[0], IDS[1]]))).referenceActivityId).toBe(IDS[0])
    expect((await t.compareRuns.execute(byDistance([IDS[1], IDS[0]], { referenceActivityId: IDS[0] }))).mode).toBe('same_distance_from_start')
  })

  it('refuses a reference that is not in the compared runs; uses the other run\'s laps when the named one has none', async () => {
    const t = compareSetup([{ laps: recorded }, { speed: 4, seconds: 800 }])
    expect(await t.compareRuns.execute(lapsOf([IDS[0], IDS[1]], { referenceActivityId: IDS[5] }))).toMatchObject({ error: 'reference_not_in_runs' })
    const swapped = await t.compareRuns.execute(byDistance([IDS[0], IDS[1]], { referenceActivityId: IDS[1] }))
    expect(swapped).toMatchObject({ ok: true, referenceActivityId: IDS[0], lapsFrom: IDS[0], computedFromTrack: [IDS[1]] })
    expect(swapped.adjustments[0]).toContain('has no recorded laps, so the laps of')
    // nothing to swap to: no run has laps
    const none = await compareSetup([{}, {}]).compareRuns.execute(lapsOf([IDS[0], IDS[1]], { referenceActivityId: IDS[1] }))
    expect(none).toMatchObject({ ok: false, error: 'reference_has_no_laps' })
    expect(none.message).toContain('which segment length')
  })

  it('still compares lap by lap when every run has laps of the same length', async () => {
    const t = compareSetup([{ laps: kmLaps(330, 322, 318) }, { laps: kmLaps(335, 320, 318, 330) }])
    const r = await t.compareRuns.execute(lapsOf([IDS[0], IDS[1]]))
    expect(r).toMatchObject({ ok: true, mode: 'lap_by_lap' })
  })

  it('asks instead of guessing when laps differ in length, and works once a reference is given', async () => {
    const miles = [1, 2, 3].map((i) => ({ lapIndex: i, startTimeS: i * 500, durationS: 520, distanceM: 1609 }))
    const t = compareSetup([{ laps: kmLaps(330, 322, 318), seconds: 1200 }, { laps: miles, seconds: 1200 }])
    const diff = await t.compareRuns.execute(lapsOf([IDS[0], IDS[1]]))
    expect(diff).toMatchObject({ ok: false, error: 'laps_not_comparable' })
    expect(diff.message).toContain('laps of 1000 m')
    expect(diff.message).toContain('laps of 1609 m')
    expect(diff.message).toContain('referenceActivityId')
    expect(diff.table).toBeUndefined()
    const ok = await t.compareRuns.execute(byDistance([IDS[0], IDS[1]], { referenceActivityId: IDS[1] }))
    expect(ok).toMatchObject({ ok: true, mode: 'same_distance_from_start', referenceActivityId: IDS[1], segmentCount: 3 })
  })

  it('refuses when no run has laps, when the reference is unclear, or when nothing can be measured', async () => {
    const none = await compareSetup([{}, {}]).compareRuns.execute(lapsOf([IDS[0], IDS[1]]))
    expect(none).toMatchObject({ ok: false, error: 'laps_missing' })
    expect(none.message).toContain('Nothing was compared')
    const unclear = await compareSetup([{ laps: kmLaps(330, 322, 318) }, { laps: kmLaps(335, 320, 318) }, {}]).compareRuns.execute(lapsOf(IDS.slice(0, 3)))
    // two runs with laps of the same length and one without: the laps are not all comparable, so the athlete chooses
    expect(unclear).toMatchObject({ ok: false, error: 'reference_needed' })
    expect(unclear.runsWithLaps).toHaveLength(2)
    const noGps = await compareSetup([{ laps: recorded }, { noStreams: true }]).compareRuns.execute(lapsOf([IDS[0], IDS[1]]))
    expect(noGps).toMatchObject({ ok: false, error: 'not_enough_comparable_runs' })
    expect(noGps.table).toBeUndefined()
    const tooShort = await compareSetup([{ laps: recorded }, { speed: 4, seconds: 100 }]).compareRuns.execute(byDistance([IDS[0], IDS[1]]))
    expect(tooShort).toMatchObject({ ok: false, error: 'no_segment_covered' })
  })

  it('refuses a reference with more recorded laps than can be compared', async () => {
    const many = Array.from({ length: 61 }, (_, i) => ({ lapIndex: i + 1, startTimeS: i * 100, durationS: 60, distanceM: 100 }))
    const r = await compareSetup([{ laps: many }, { speed: 5, seconds: 2000 }]).compareRuns.execute(lapsOf([IDS[0], IDS[1]]))
    expect(r).toMatchObject({ ok: false, error: 'too_many_segments' })
    expect(r.message).toContain('61 selected laps')
  })

  it('accepts referenceActivityId in the payloads a model sends', () => {
    const t = setup()
    expect(t.compareRuns.inputSchema.safeParse({ by: 'laps', activityIds: IDS.slice(0, 2), referenceActivityId: IDS[0] }).success).toBe(true)
    expect(t.compareRuns.inputSchema.safeParse({ by: 'laps', referenceActivityId: null }).success).toBe(true)
  })

  it("never reads another athlete's run", async () => {
    const t = compareSetup([{}, {}])
    const db = makeFakeSupabase({ tables: { activities: [{ id: IDS[0], user_id: 'other', sport_type: 'run', started_at: '2026-12-10T08:00:00.000Z' }, { id: IDS[1], user_id: 'u1', sport_type: 'run', started_at: '2026-12-09T08:00:00.000Z' }] } })
    const tools = buildAnalystTools(db.client as unknown as SupabaseClient<Database>, 'u1', { locale: 'en', units: 'metric', timeZone: 'UTC' }) as unknown as ReturnType<typeof setup>
    expect(await tools.compareRuns.execute({ activityIds: [IDS[0], IDS[1]], by: 'laps', lengthM: null })).toMatchObject({ error: 'run_not_found' })
    void t
  })

  it('accepts the payloads a model sends', () => {
    const t = setup()
    expect(t.compareRuns.inputSchema.safeParse({ by: 'laps' }).success).toBe(true)
    expect(t.compareRuns.inputSchema.safeParse({ activityIds: IDS.slice(0, 2), by: 'fastest_segment', lengthM: 1000 }).success).toBe(true)
    expect(t.compareRuns.inputSchema.safeParse({}).success).toBe(false) // by is required
  })
})

describe('needsClarification', () => {
  it('returns the question and at most 4 trimmed options as a stop', async () => {
    const r = await setup().needsClarification.execute({ question: '  Which runs?  ', options: [' Last 3 runs ', 'Last 5 runs', 'A', 'B', 'C', ''] })
    expect(r).toMatchObject({ ok: false, error: 'needs_clarification', question: 'Which runs?' })
    expect(r.options).toEqual(['Last 3 runs', 'Last 5 runs', 'A', 'B'])
    expect((await setup().needsClarification.execute({ question: 'Which lap?', options: null })).options).toEqual([])
  })
})

describe('getRecordedLaps pace filter (the "fastest laps under 5 min/km" screenshot)', () => {
  // Stored like the Strava import of the screenshot's run: lap numbers from 0, manual laps of different lengths.
  const stored = [
    { lapIndex: 0, startTimeS: 0, durationS: 622, distanceM: 2160 },
    { lapIndex: 1, startTimeS: 622, durationS: 578, distanceM: 1720 },
    { lapIndex: 2, startTimeS: 1200, durationS: 668, distanceM: 2440 },
    { lapIndex: 3, startTimeS: 1868, durationS: 1567, distanceM: 4580 },
    { lapIndex: 4, startTimeS: 3435, durationS: 590, distanceM: 2060 },
    { lapIndex: 5, startTimeS: 4025, durationS: 633, distanceM: 1360 },
  ]
  const args = { activityId: null, date: null, rankBy: 'fastest', top: null, sortBy: null, slowerThan: null }

  it('shows only the laps at 5:00 /km or faster, numbered from 1, and says how many did not match', async () => {
    const r = await setup({ laps: stored }).getRecordedLaps.execute({ ...args, fasterThan: '5:00' })
    expect(r).toMatchObject({ ok: true, matchingLaps: 3, lapsOutsideFilter: 3, paceFilter: { fasterThanSPerKm: 300 } })
    expect(r.table.title).toBe('3 recorded laps at 5:00 /km or faster')
    // lap order, watch numbering from 1: laps 1, 3, 5 (4:48, 4:34, 4:46)
    expect(r.table.rows.map((x: { cells: { lap: string; pace: string; index: string } }) => [x.cells.lap, x.cells.pace, x.cells.index])).toEqual([
      ['1', '4:48 /km', '3'],
      ['3', '4:34 /km', '1'],
      ['5', '4:46 /km', '2'],
    ])
    expect(r.table.rows.every((x: { cells: { lap: string } }) => x.cells.lap !== '0')).toBe(true)
    expect(r.table.footnotes.join(' ')).toContain('3 other lap(s) do not match')
    expect(r.fastestLap).toMatchObject({ lapIndex: 3 })
  })

  it('does not add slower laps when the model also asked for 4', async () => {
    const r = await setup({ laps: stored }).getRecordedLaps.execute({ ...args, top: 4, fasterThan: '5:00' })
    expect(r.table.rows).toHaveLength(3)
    expect(r.table.footnotes.join(' ')).toContain('Only 3 lap(s) match, fewer than the 4 asked')
  })

  it('a pace condition alone selects the matching laps, even without rankBy', async () => {
    const r = await setup({ laps: stored }).getRecordedLaps.execute({ ...args, rankBy: null, fasterThan: '5' })
    expect(r.matchingLaps).toBe(3)
  })

  it('says "no lap" instead of showing others, and refuses a value that is not a pace', async () => {
    const none = await setup({ laps: stored }).getRecordedLaps.execute({ ...args, fasterThan: '3:30' })
    expect(none).toMatchObject({ ok: false, error: 'no_lap_matches' })
    expect(none.message).toContain('3:30 /km or faster')
    expect(none.table).toBeUndefined()
    const bad = await setup({ laps: stored }).getRecordedLaps.execute({ ...args, fasterThan: 'fast' })
    expect(bad).toMatchObject({ ok: false, error: 'invalid_pace' })
    const crossed = await setup({ laps: stored }).getRecordedLaps.execute({ ...args, fasterThan: '4:00', slowerThan: '5:00' })
    expect(crossed).toMatchObject({ ok: false, error: 'invalid_pace' })
  })

  it('without a filter lists every lap numbered 1 to 6 and leaves none of these real laps out', async () => {
    const r = await setup({ laps: stored }).getRecordedLaps.execute({ ...args, rankBy: null })
    expect(r.table.rows.map((x: { cells: { index: string } }) => x.cells.index)).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(r.partialLapsLeftOut).toBe(0)
  })

  it('accepts the filter fields in the payloads a model sends', () => {
    const schema = setup().getRecordedLaps.inputSchema
    expect(schema.safeParse({ rankBy: 'fastest', fasterThan: '5:00' }).success).toBe(true)
    expect(schema.safeParse({ fasterThan: null, slowerThan: null }).success).toBe(true)
  })
})

describe('getRecordedLaps ranking', () => {
  const lap = (i: number, durationS: number, distanceM = 1000) => ({ lapIndex: i, startTimeS: (i - 1) * 330, durationS, distanceM, avgPaceSPerKm: Math.round((durationS / distanceM) * 1000) })
  const many = [lap(1, 330), lap(2, 322), lap(3, 318), lap(4, 325), lap(5, 318), lap(6, 340), lap(7, 335), lap(8, 329), lap(9, 50, 200)]
  const args = { activityId: null, date: null }

  it('without rankBy returns every lap in order, and still states the fastest and slowest lap', async () => {
    const r = await setup({ laps: many }).getRecordedLaps.execute({ ...args, rankBy: null, top: null })
    expect(r.table.rows.map((x: { cells: { index: string } }) => x.cells.index)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
    expect(r.fastestLap).toMatchObject({ lapIndex: 3 })
    expect(r.slowestLap).toMatchObject({ lapIndex: 6 })
    expect(r.partialLapsLeftOut).toBe(1)
    expect(r.ranking).toBeUndefined()
  })

  it('selects the fastest laps by pace but shows them in lap order by default; Rank is the position by pace in the whole run', async () => {
    const r = await setup({ laps: many }).getRecordedLaps.execute({ ...args, rankBy: 'fastest', top: 3 })
    expect(r.rankedBy).toBe('fastest')
    expect(r.shownIn).toBe('lap_order')
    // facts stay in rank order whatever the display order
    expect(r.ranking.map((x: { rank: number; lapIndex: number }) => [x.rank, x.lapIndex])).toEqual([[1, 3], [2, 5], [3, 2]])
    expect(r.table.title).toBe('Fastest 3 recorded laps')
    expect(r.table.columns.slice(0, 2).map((c: { label: string }) => c.label)).toEqual(['Rank', 'Lap'])
    // rows by lap number: lap 2 (rank 3), lap 3 (rank 1), lap 5 (rank 2)
    expect(r.table.rows.map((x: { cells: { index: string; lap: string } }) => [x.cells.lap, x.cells.index])).toEqual([['2', '3'], ['3', '1'], ['5', '2']])
    // the best lap is highlighted wherever it is
    expect(r.table.rows.map((x: { kind: string }) => x.kind)).toEqual(['normal', 'work', 'normal'])
    expect(r.table.footnotes.some((n: string) => n.includes('shown in lap order'))).toBe(true)
    expect(r.table.footnotes.some((n: string) => n.includes('last lap is a short leftover'))).toBe(true)
  })

  it('sorts by pace only when asked: fastest first for fastest, slowest first for slowest', async () => {
    const t = setup({ laps: many })
    const byPace = await t.getRecordedLaps.execute({ ...args, rankBy: 'fastest', top: 3, sortBy: 'pace' })
    expect(byPace.shownIn).toBe('pace_order')
    expect(byPace.table.rows.map((x: { cells: { lap: string; index: string } }) => [x.cells.lap, x.cells.index])).toEqual([['3', '1'], ['5', '2'], ['2', '3']])
    expect(byPace.table.footnotes.some((n: string) => n.startsWith('Sorted by pace'))).toBe(true)
    const slow = await t.getRecordedLaps.execute({ ...args, rankBy: 'slowest', top: 3, sortBy: 'pace' })
    expect(slow.table.rows.map((x: { cells: { lap: string } }) => x.cells.lap)).toEqual(['6', '7', '1'])
    const slowByLap = await t.getRecordedLaps.execute({ ...args, rankBy: 'slowest', top: 3, sortBy: null })
    expect(slowByLap.table.rows.map((x: { cells: { lap: string } }) => x.cells.lap)).toEqual(['1', '6', '7'])
    // an unknown sortBy falls back to lap order, and sortBy does nothing without rankBy
    expect((await t.getRecordedLaps.execute({ ...args, rankBy: 'fastest', top: 3, sortBy: 'speed' })).shownIn).toBe('lap_order')
    const all = await t.getRecordedLaps.execute({ ...args, rankBy: null, top: null, sortBy: 'pace' })
    expect(all.table.rows.map((x: { cells: { index: string } }) => x.cells.index)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
  })

  it('defaults to 3 ranked laps, supports slowest, a single lap title, and ignores an unknown rankBy', async () => {
    const t = setup({ laps: many })
    expect((await t.getRecordedLaps.execute({ ...args, rankBy: 'fastest', top: null })).table.rows).toHaveLength(3)
    const slow = await t.getRecordedLaps.execute({ ...args, rankBy: 'slowest', top: 1 })
    expect(slow.table.title).toBe('Slowest recorded lap')
    expect(slow.ranking[0]).toMatchObject({ rank: 1, lapIndex: 6 })
    expect(slow.table.rows[0].cells).toMatchObject({ index: '1', lap: '6' })
    const best = await t.getRecordedLaps.execute({ ...args, rankBy: 'fastest', top: 1 })
    expect(best.table.title).toBe('Fastest recorded lap')
    expect((await t.getRecordedLaps.execute({ ...args, rankBy: 'quickest', top: 2 })).table.rows).toHaveLength(9)
  })

  it('lists the candidates instead of failing when the date has several runs', async () => {
    const tools = searchTools([runRow('550e8400-e29b-41d4-a716-4466554400b1', '2026-12-08T06:00:00.000Z', 5), runRow('550e8400-e29b-41d4-a716-4466554400b2', '2026-12-08T17:00:00.000Z', 10)])
    const r = await tools.getRecordedLaps.execute({ date: '2026-12-08', rankBy: 'fastest', top: 1 })
    expect(r).toMatchObject({ ok: false, error: 'ambiguous' })
    expect(r.table.rows).toHaveLength(2)
  })

  it('accepts the payloads a model sends (all new fields optional-by-null)', () => {
    const schema = setup().getRecordedLaps.inputSchema
    expect(schema.safeParse({}).success).toBe(true)
    expect(schema.safeParse({ rankBy: 'fastest', top: 3 }).success).toBe(true)
    expect(schema.safeParse({ rankBy: 'fastest', top: 3, sortBy: 'pace' }).success).toBe(true)
    expect(schema.safeParse({ activityId: null, date: null, rankBy: null, top: null }).success).toBe(true)
  })
})

describe('searchRuns', () => {
  const a = '550e8400-e29b-41d4-a716-4466554400a1'
  const b = '550e8400-e29b-41d4-a716-4466554400a2'

  it('finds the marathon a month ago instead of the latest 7 km run', async () => {
    const tools = searchTools([
      runRow(a, '2026-12-08T08:00:00.000Z', 7),
      runRow(b, '2026-11-12T08:00:00.000Z', 42.3, 'Marathon de Paris'),
    ])
    const r = await tools.searchRuns.execute({ distanceKm: 42.195, durationMin: null, text: null, date: null, dateFrom: null, dateTo: null, timeOfDay: null, startTime: null })
    expect(r).toMatchObject({ ok: true, activityId: b, date: '2026-11-12', approximate: false })
    // the same by name
    const byName = await tools.searchRuns.execute({ text: 'marathon' })
    expect(byName).toMatchObject({ ok: true, activityId: b })
  })

  it('takes a race name: the marathon is 42.195 km whatever number the model had in mind', async () => {
    const tools = searchTools([runRow(a, '2026-12-08T08:00:00.000Z', 7), runRow(b, '2026-11-12T08:00:00.000Z', 42.9)])
    const r = await tools.searchRuns.execute({ event: 'marathon', distanceKm: 10 })
    expect(r).toMatchObject({ ok: true, activityId: b, approximate: false })
    expect(r.searched).toEqual({ distanceKm: 42.195, matchWithinKm: 1, fitWithinKm: 3 })
    const half = searchTools([runRow(a, '2026-12-08T08:00:00.000Z', 21.3)])
    expect(await half.searchRuns.execute({ event: 'half_marathon' })).toMatchObject({ ok: true, activityId: a })
    // an unknown event is ignored, the distance given is used
    expect(await tools.searchRuns.execute({ event: 'parkrun', distanceKm: 7 })).toMatchObject({ ok: true, activityId: a })
  })

  it('reports the margins it applied, also when it asks or finds nothing', async () => {
    const two = searchTools([runRow(a, '2026-12-01T08:00:00.000Z', 10.5), runRow(b, '2026-12-08T08:00:00.000Z', 9.5)])
    expect((await two.searchRuns.execute({ event: '10k' })).searched).toEqual({ distanceKm: 10, matchWithinKm: 0.25, fitWithinKm: 0.7 })
    const none = searchTools([runRow(a, '2026-12-08T08:00:00.000Z', 7)])
    expect((await none.searchRuns.execute({ durationMin: 45 })).searched).toEqual({ durationMin: 45, matchWithinMin: 2, fitWithinMin: 5 })
  })

  it('lists 9.5 km and 10.5 km for a 10 km run, latest first, as a table', async () => {
    const tools = searchTools([runRow(a, '2026-12-01T08:00:00.000Z', 10.5), runRow(b, '2026-12-08T08:00:00.000Z', 9.5)])
    const r = await tools.searchRuns.execute({ distanceKm: 10 })
    expect(r).toMatchObject({ ok: false, error: 'ambiguous' })
    expect(r.candidates.map((x: { activityId: string }) => x.activityId)).toEqual([b, a])
    expect(r.table.rows.map((x: { cells: { index: string; distance: string } }) => [x.cells.index, x.cells.distance])).toEqual([['1', '9.50 km'], ['2', '10.50 km']])
    expect(r.table.title).toBe('Which run do you mean?')
    expect(r.message).toContain('do not call other tools')
  })

  it('returns the latest run when the two latest are about the same distance, flagged approximate', async () => {
    const tools = searchTools([runRow(a, '2026-12-01T08:00:00.000Z', 9.55), runRow(b, '2026-12-08T08:00:00.000Z', 9.5)])
    const r = await tools.searchRuns.execute({ distanceKm: 10 })
    expect(r).toMatchObject({ ok: true, activityId: b, approximate: true })
    expect(r.note).toContain('closest fit')
  })

  it('gives the closest runs and no pick when nothing fits', async () => {
    const tools = searchTools([runRow(a, '2026-12-08T08:00:00.000Z', 7), runRow(b, '2026-11-01T08:00:00.000Z', 21)])
    const r = await tools.searchRuns.execute({ distanceKm: 42.195 })
    expect(r).toMatchObject({ ok: false, error: 'no_match' })
    expect(r.nearest[0].activityId).toBe(b)
    expect(r.table.title).toBe('No run fits. Closest runs:')
    expect((await searchTools([]).searchRuns.execute({ distanceKm: 10 })).table).toBeUndefined()
  })

  it('searches by duration, time of day (local) and date range', async () => {
    const tools = searchTools([
      { ...runRow(a, '2026-12-08T06:30:00.000Z', 9), duration_s: 45 * 60 }, // 07:30 in Paris
      { ...runRow(b, '2026-12-05T17:00:00.000Z', 12), duration_s: 70 * 60 }, // 18:00 in Paris
    ])
    expect(await tools.searchRuns.execute({ durationMin: 45 })).toMatchObject({ ok: true, activityId: a })
    expect(await tools.searchRuns.execute({ timeOfDay: 'evening' })).toMatchObject({ ok: true, activityId: b, startTime: '18:00' })
    expect(await tools.searchRuns.execute({ dateFrom: '2026-12-01', dateTo: '2026-12-06' })).toMatchObject({ ok: true, activityId: b })
    expect(await tools.searchRuns.execute({ startTime: '07:00' })).toMatchObject({ ok: true, activityId: a })
  })

  it('ignores invalid arguments instead of failing, and without criteria returns the latest run', async () => {
    const tools = searchTools([runRow(a, '2026-12-08T08:00:00.000Z', 7), runRow(b, '2026-11-01T08:00:00.000Z', 21)])
    const r = await tools.searchRuns.execute({ distanceKm: -5, durationMin: 99999, timeOfDay: 'lunch', date: 'yesterday', startTime: '25:99' })
    expect(r).toMatchObject({ ok: true, activityId: a })
    expect(tools.searchRuns.inputSchema.safeParse({}).success).toBe(true)
    expect(tools.searchRuns.inputSchema.safeParse({ distanceKm: 42.195, text: 'marathon' }).success).toBe(true)
  })

  it("never searches another athlete's runs", async () => {
    const tools = searchTools([{ ...runRow(a, '2026-12-08T08:00:00.000Z', 42.2), user_id: 'someone-else' }])
    expect(await tools.searchRuns.execute({ distanceKm: 42.195 })).toMatchObject({ ok: false, error: 'no_match' })
  })

  it('makes every other tool list the candidates when a date has several runs', async () => {
    const tools = searchTools([runRow(a, '2026-12-08T06:00:00.000Z', 5), runRow(b, '2026-12-08T17:00:00.000Z', 10)])
    const r = await tools.getRecordedLaps.execute({ date: '2026-12-08' })
    expect(r).toMatchObject({ ok: false, error: 'ambiguous' })
    const o = await tools.getRunOverview.execute({ date: '2026-12-08' })
    expect(o.table.rows).toHaveLength(2)
    expect(o.table.rows[0].cells.when).toBe('2026-12-08 18:00')
  })

  it('findRuns lists the latest runs with their start time', async () => {
    const tools = searchTools([runRow(a, '2026-11-01T08:00:00.000Z', 21), runRow(b, '2026-12-08T08:00:00.000Z', 7)])
    const r = await tools.findRuns.execute({ limit: 1 })
    expect(r.runs).toHaveLength(1)
    expect(r.runs[0]).toMatchObject({ activityId: b, date: '2026-12-08', startTime: '09:00' })
  })
})

describe('buildAnalystSystemPrompt', () => {
  it('carries the date, zone, units, reply language and the accuracy rules', () => {
    const p = buildAnalystSystemPrompt({ today: '2026-12-12', timeZone: 'Europe/Paris', units: 'metric', language: 'fr' })
    expect(p).toContain('2026-12-12')
    expect(p).toContain('Europe/Paris')
    expect(p).toContain('Always reply in French')
    expect(p).toContain('Every number you write comes from a tool result')
    expect(p).toContain('getRecordedLaps')
    expect(p).toContain('Do not recompute what was recorded')
    expect(p).toContain('call searchRuns first')
    expect(p).toContain('Show the selected laps in lap order')
    expect(p).toContain('goes in fasterThan / slowerThan')
    expect(p).toContain('never fill the table with laps that do not match')
    expect(p).toContain('is a selection, not an order')
    expect(p).toContain('## When you are not certain')
    expect(p).toContain('Never assume')
    expect(p).toContain('Could not find')
    expect(p).toContain('Could not compare')
    expect(p).toContain('Do NOT answer with fixed 1 km splits')
    expect(p).toContain('with matchBy "gps" (the default)')
    expect(p).toContain('use those ids directly in every tool')
    expect(p).toContain('A run without recorded laps can always be compared')
    expect(p).toContain('do not call getRecordedLaps on that run first')
    expect(p).toContain('call compareRuns')
    expect(p).toContain('never rank, sort or compare numbers in your head')
    expect(p).toContain('do not try several lengths')
    expect(p).toContain('Never call getBestSegments or getSplitsEvery more than twice')
    expect(p).toContain('approximate=true')
    expect(p).not.toMatch(/training plan for/i)
  })
})
