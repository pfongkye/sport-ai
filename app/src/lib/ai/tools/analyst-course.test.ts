import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { buildAnalystTools } from './analyst'
import { E, N, S, W, routeRun, type Leg } from '../analyst/__fixtures__/route'
import type { StreamPoint } from '../analyst/series'

const REF = '550e8400-e29b-41d4-a716-4466554400d0'
const SUN = '550e8400-e29b-41d4-a716-4466554400d1'
const leg = (dir: { dx: number; dy: number }, m: number, speed: number): Leg => ({ ...dir, m, speed })

/** Today: 1000 m east (lap 1, 250 s = 4:10 /km), 400 m north (lap 2, 90 s = 3:45 /km), 400 m east (lap 3, 95 s = 3:58 /km). */
const REF_LEGS = [leg(E, 1000, 4), leg(N, 400, 400 / 90), leg(E, 400, 400 / 95)]
const REF_LAPS = [
  { lapIndex: 1, startTimeS: 0, durationS: 250, distanceM: 1000 },
  { lapIndex: 2, startTimeS: 250, durationS: 90, distanceM: 400 },
  { lapIndex: 3, startTimeS: 340, durationS: 95, distanceM: 400 },
]

function tools(other: StreamPoint[] | null, opts: { refHasGps?: boolean } = {}) {
  const row = (id: string, day: number, raw: unknown) => ({
    id, user_id: 'u1', sport_type: 'run', started_at: `2026-12-${String(day).padStart(2, '0')}T11:00:00.000Z`, distance_m: 1800, duration_s: 435, avg_hr_bpm: 150, notes: null, raw_data: raw,
  })
  const streams: Record<string, unknown>[] = []
  if (opts.refHasGps !== false) streams.push({ activity_id: REF, user_id: 'u1', stream_type: 'latlng', data: routeRun(REF_LEGS) })
  else streams.push({ activity_id: REF, user_id: 'u1', stream_type: 'pace', data: Array.from({ length: 400 }, (_, t) => ({ t, v: 250 })) })
  if (other) streams.push({ activity_id: SUN, user_id: 'u1', stream_type: 'latlng', data: other })
  const db = makeFakeSupabase({ tables: { activities: [row(REF, 13, { laps: REF_LAPS }), row(SUN, 7, null)], activity_streams: streams } })
  return buildAnalystTools(db.client as unknown as SupabaseClient<Database>, 'u1', { locale: 'en', units: 'metric', timeZone: 'UTC' }) as unknown as Record<string, { execute: (a: Record<string, unknown>) => Promise<Record<string, any>> }> // eslint-disable-line @typescript-eslint/no-explicit-any
}
const cmp = (t: ReturnType<typeof tools>, extra: Record<string, unknown> = {}) =>
  t.compareRuns.execute({ activityIds: [REF, SUN], by: 'laps', lengthM: null, referenceActivityId: null, matchBy: null, lapNumbers: null, fasterThan: null, slowerThan: null, ...extra })
type Row = { kind: string; cells: Record<string, string> }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const cells = (r: Record<string, any>) => (r.table.rows as Row[]).map((x) => [x.cells.index, x.cells.segment, x.cells.ref, x.cells.p0, x.cells.g0])

// Sunday: started 600 m west and 300 m south, joined the route, ran it at 5 m/s.
const SUNDAY_ELSEWHERE = routeRun([leg(N, 300, 5), leg(E, 600, 5), leg(E, 1000, 5), leg(N, 400, 5), leg(E, 400, 5)], { x0: -600, y0: -300 })

describe('compareRuns by laps on the same GPS stretches (default)', () => {
  it('times each recorded lap where the other run ran the same road, even from another start', async () => {
    const r = await cmp(tools(SUNDAY_ELSEWHERE))
    expect(r).toMatchObject({ ok: true, mode: 'same_stretch_gps', referenceActivityId: REF, comparedLaps: [1, 2, 3] })
    expect(r.table.title).toBe('Recorded laps of 2026-12-13 on the same stretches')
    expect(r.table.columns.map((c: { label: string }) => c.label)).toEqual(['#', 'km', '2026-12-13\n(recorded)', '2026-12-07\n(same road)', 'Gap'])
    expect(cells(r)).toEqual([
      ['1', '0.00–1.00', '4:10 /km', '3:20 /km', '−50.0 s'],
      ['2', '1.00–1.40', '3:45 /km', '3:20 /km', '−10.0 s'],
      ['3', '1.40–1.80', '3:58 /km', '3:20 /km', '−15.0 s'],
      ['Total', '–', '4:02 /km', '3:20 /km', '−1:15.0'],
    ])
    expect(r.laps[0].others[0].passes).toEqual([{ timeS: 200, paceSPerKm: 200, gapS: -50 }])
  })

  it('gives different, wrong-place numbers with matchBy "distance" on the same data (the old behaviour, now an option)', async () => {
    const r = await cmp(tools(SUNDAY_ELSEWHERE), { matchBy: 'distance' })
    expect(r.mode).toBe('same_distance_from_start')
    // Sunday's first 1000 m are its 300 m north + 600 m east warm-up plus 100 m: not lap 1's road.
    expect(r.segments[0].others[0].timeS).toBe(200)
    expect(r.table.title).toBe('Same segments as the recorded laps of 2026-12-13')
  })

  it('compares only the selected laps, keeping their real position', async () => {
    const r = await cmp(tools(SUNDAY_ELSEWHERE), { lapNumbers: [1, 3] })
    expect(r.comparedLaps).toEqual([1, 3])
    expect(cells(r).map((c) => [c[0], c[1]])).toEqual([['1', '0.00–1.00'], ['3', '1.40–1.80'], ['Total', '–']])
  })

  it('compares only the laps that pass a pace filter ("the laps under 4:00 /km")', async () => {
    const r = await cmp(tools(SUNDAY_ELSEWHERE), { fasterThan: '4:00' })
    expect(r.comparedLaps).toEqual([2, 3])
    expect(r.table.rows.filter((x: Row) => x.kind !== 'summary').map((x: Row) => x.cells.index)).toEqual(['2', '3'])
  })

  it('shows a dash and a note for a stretch the other run did not run, and no total', async () => {
    const onlyLap1 = routeRun([leg(E, 1000, 5), leg(S, 300, 5)])
    const r = await cmp(tools(onlyLap1))
    expect(cells(r)).toEqual([
      ['1', '0.00–1.00', '4:10 /km', '3:20 /km', '−50.0 s'],
      ['2', '1.00–1.40', '3:45 /km', '–', '–'],
      ['3', '1.40–1.80', '3:58 /km', '–', '–'],
    ])
    const notes = r.table.footnotes.join(' | ')
    expect(notes).toContain('Lap 2: 2026-12-07 · 1.80 km did not run this stretch.')
    expect(notes).toContain('Lap 3: 2026-12-07 · 1.80 km did not run this stretch.')
  })

  it('lists every pass of a loop course, one row each', async () => {
    const loop = (v: number) => [leg(E, 1000, v), leg(N, 400, v), leg(W, 1000, v), leg(S, 400, v)]
    const r = await cmp(tools(routeRun([...loop(4), ...loop(5)])), { lapNumbers: [2] })
    expect(cells(r).map((c) => [c[0], c[3]])).toEqual([['2 (1)', '4:10 /km'], ['2 (2)', '3:20 /km']])
    expect(r.table.footnotes.join(' ')).toContain('Every pass is shown; none is picked.')
  })

  it('refuses instead of guessing', async () => {
    const elsewhere = routeRun([leg(E, 2000, 5)], { y0: 5000 })
    const none = await cmp(tools(elsewhere))
    expect(none).toMatchObject({ ok: false, error: 'no_stretch_found' })
    expect(none.table).toBeUndefined()
    expect(await cmp(tools(null))).toMatchObject({ ok: false, error: 'not_enough_comparable_runs' })
    const noRefGps = await cmp(tools(SUNDAY_ELSEWHERE, { refHasGps: false }))
    expect(noRefGps).toMatchObject({ ok: false, error: 'reference_has_no_gps' })
    expect(noRefGps.message).toContain('only if the athlete asks')
    expect(await cmp(tools(SUNDAY_ELSEWHERE), { lapNumbers: [4] })).toMatchObject({ ok: false, error: 'unknown_laps' })
    expect(await cmp(tools(SUNDAY_ELSEWHERE), { fasterThan: '3:00' })).toMatchObject({ ok: false, error: 'no_lap_matches' })
    expect(await cmp(tools(SUNDAY_ELSEWHERE), { fasterThan: 'quick' })).toMatchObject({ ok: false, error: 'invalid_pace' })
    expect(await cmp(tools(SUNDAY_ELSEWHERE), { matchBy: 'shape' })).toMatchObject({ ok: false, error: 'invalid_match' })
    // lap number against lap number is impossible when Sunday has no laps: the same stretches are used, and the table says so
    const byNumber = await cmp(tools(SUNDAY_ELSEWHERE), { matchBy: 'lap_number' })
    expect(byNumber).toMatchObject({ ok: true, mode: 'same_stretch_gps' })
    expect(byNumber.table.footnotes[0]).toContain('instead of by lap number')
  })
})

describe('a run without recorded laps is computed, never a reason to refuse (the "Sunday has no laps" screenshot)', () => {
  it('"compare with Sunday\'s laps": Sunday named as the reference, today\'s laps used, Sunday computed from its GPS', async () => {
    const r = await cmp(tools(SUNDAY_ELSEWHERE), { referenceActivityId: SUN, fasterThan: '4:00' })
    expect(r).toMatchObject({ ok: true, mode: 'same_stretch_gps', referenceActivityId: REF, lapsFrom: REF, computedFromTrack: [SUN], comparedLaps: [2, 3] })
    const notes = r.table.footnotes.join(' | ')
    expect(notes).toContain('2026-12-07 · 1.80 km has no recorded laps, so the laps of 2026-12-13 · 1.80 km are used.')
    expect(notes).toContain('its times are computed from its own GPS track, on the laps of 2026-12-13')
    expect(r.laps.map((l: { others: { passes: unknown[] }[] }) => l.others[0].passes.length)).toEqual([1, 1])
  })

  it('the default call (no reference, no matchBy) also computes and says so in the table', async () => {
    const r = await cmp(tools(SUNDAY_ELSEWHERE))
    expect(r.computedFromTrack).toEqual([SUN])
    expect(r.adjustments).toBeUndefined()
    expect(r.table.footnotes[0]).toContain('has no recorded laps: its times are computed from its own GPS track')
  })

  it('listing the laps of a run without laps points the model to the comparison instead of a refusal', async () => {
    const r = await tools(SUNDAY_ELSEWHERE).getRecordedLaps.execute({ activityId: SUN, date: null, rankBy: null, top: null, sortBy: null, fasterThan: null, slowerThan: null })
    expect(r).toMatchObject({ ok: false, error: 'no_recorded_laps' })
    expect(r.forComparison).toContain('call compareRuns by "laps"')
  })
})

describe('getRecordedLaps reports the laps it showed (for follow-up questions)', () => {
  it('lists the shown lap numbers', async () => {
    const r = await tools(null).getRecordedLaps.execute({ activityId: REF, date: null, rankBy: 'fastest', top: 2, sortBy: null, fasterThan: null, slowerThan: null })
    expect(r.shownLaps).toEqual([2, 3])
  })
})
