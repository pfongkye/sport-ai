import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { makeFakeSupabase } from '@/lib/plan/__fixtures__/fake-supabase'
import { syntheticRun } from '@/lib/ai/analyst/__fixtures__/synthetic-run'
import { listCandidates, loadComparison, readCompareSettings } from './load'

const id = (n: number) => `550e8400-e29b-41d4-a716-${String(n).padStart(12, '0')}`
const run = (n: number, userId: string, distanceM: number, startedAt = `2026-05-0${n}T08:00:00.000Z`, sport = 'run') => ({
  id: id(n), user_id: userId, sport_type: sport, started_at: startedAt, distance_m: distanceM, duration_s: distanceM / 4, avg_hr_bpm: 150, notes: null, raw_data: null,
})

function setup(settings: Record<string, unknown>[] = []) {
  const r = syntheticRun([{ seconds: 100, speed: 4, hr: 150 }])
  const db = makeFakeSupabase({
    tables: {
      activities: [run(1, 'u1', 5000), run(2, 'u1', 5100), run(3, 'u1', 10000), run(4, 'u2', 5000), run(5, 'u1', 5000, '2026-05-05T08:00:00.000Z', 'ride')],
      activity_streams: [{ activity_id: id(1), user_id: 'u1', stream_type: 'latlng', data: r.latlng }],
      user_settings: settings,
    },
  })
  return db.client as unknown as SupabaseClient<Database>
}

describe('loadComparison', () => {
  it('keeps the first id as reference and loads series (null without streams)', async () => {
    const o = await loadComparison(setup(), 'u1', [id(2), id(1)], 'UTC')
    expect(o.ok && o.inputs.map((i) => [i.run.id, i.series != null])).toEqual([[id(2), false], [id(1), true]])
  })

  it('refuses fewer than 2, more than 6 and invalid ids with 400', async () => {
    const db = setup()
    expect(await loadComparison(db, 'u1', [id(1)], 'UTC')).toMatchObject({ ok: false, status: 400 })
    expect(await loadComparison(db, 'u1', [id(1), id(1)], 'UTC')).toMatchObject({ ok: false, status: 400 })
    expect(await loadComparison(db, 'u1', [1, 2, 3, 4, 5, 6, 7].map(id), 'UTC')).toMatchObject({ ok: false, status: 400 })
    expect(await loadComparison(db, 'u1', [id(1), 'nope'], 'UTC')).toMatchObject({ ok: false, status: 400 })
  })

  it("answers 404 for another athlete's run, a non-run and an unknown id", async () => {
    const db = setup()
    expect(await loadComparison(db, 'u1', [id(1), id(4)], 'UTC')).toMatchObject({ ok: false, status: 404 })
    expect(await loadComparison(db, 'u1', [id(1), id(5)], 'UTC')).toMatchObject({ ok: false, status: 404 })
    expect(await loadComparison(db, 'u1', [id(1), id(9)], 'UTC')).toMatchObject({ ok: false, status: 404 })
  })
})

describe('listCandidates', () => {
  it('excludes the reference and flags runs of a similar distance', async () => {
    const o = await listCandidates(setup(), 'u1', id(1), 'UTC')
    expect(o.ok && o.candidates.map((c) => [c.id, c.similar])).toEqual([[id(3), false], [id(2), true]])
    expect(o.ok && o.reference.id).toBe(id(1))
  })

  it('adds preselected runs that are outside the window, only when they are the athlete\'s', async () => {
    const o = await listCandidates(setup(), 'u1', id(1), 'UTC', 1, [id(2), id(2), id(4), 'nope'])
    expect(o.ok && o.candidates.map((c) => c.id)).toEqual([id(3), id(2)])
  })

  it('is not found for a run of another athlete', async () => {
    expect(await listCandidates(setup(), 'u1', id(4), 'UTC')).toMatchObject({ ok: false, status: 404 })
  })
})

describe('readCompareSettings', () => {
  const req = (headers: Record<string, string> = {}) => new Request('http://x', { headers })
  it('uses saved units, language and time zone', async () => {
    const db = setup([{ user_id: 'u1', units: 'imperial', language: 'fr', timezone: 'Europe/Paris' }])
    expect(await readCompareSettings(db, 'u1', req({ 'accept-language': 'en' }))).toEqual({ units: 'imperial', locale: 'fr', tz: 'Europe/Paris' })
  })
  it('falls back to the request, then metric and UTC', async () => {
    expect(await readCompareSettings(setup(), 'u1', req({ cookie: 'lang=fr; tz=Asia%2FTokyo' }))).toEqual({ units: 'metric', locale: 'fr', tz: 'Asia/Tokyo' })
    expect(await readCompareSettings(setup(), 'u1', req())).toEqual({ units: 'metric', locale: 'en', tz: 'UTC' })
  })
})
