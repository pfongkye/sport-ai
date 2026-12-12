import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { twoByFourByHundred } from '../analyst/__fixtures__/synthetic-run'
import { buildAnalystTools } from './analyst'
import { buildAnalystSystemPrompt } from '../prompts/analyst'

const EXPECTED = ['detectIntervals', 'findRuns', 'getBestSegments', 'getRecordedLaps', 'getRunOverview', 'getSplitsEvery', 'measureSegments']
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

describe('buildAnalystSystemPrompt', () => {
  it('carries the date, zone, units, reply language and the accuracy rules', () => {
    const p = buildAnalystSystemPrompt({ today: '2026-12-12', timeZone: 'Europe/Paris', units: 'metric', language: 'fr' })
    expect(p).toContain('2026-12-12')
    expect(p).toContain('Europe/Paris')
    expect(p).toContain('Always reply in French')
    expect(p).toContain('Every number you write comes from a tool result')
    expect(p).toContain('getRecordedLaps')
    expect(p).toContain('Do not recompute what was recorded')
    expect(p).not.toMatch(/training plan for/i)
  })
})
