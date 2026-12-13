import { describe, it, expect } from 'vitest'
import { pickRun, type RunQuery, type SearchableRun } from './search'

const EMPTY: RunQuery = { distanceM: null, durationS: null, text: null, date: null, dateFrom: null, dateTo: null, timeOfDay: null, startTime: null }
const q = (o: Partial<RunQuery>): RunQuery => ({ ...EMPTY, ...o })

let n = 0
/** A run `daysAgo` days before 2026-12-12 at the given local time. */
function run(distanceKm: number | null, daysAgo: number, o: Partial<SearchableRun> & { durationMin?: number; time?: string } = {}): SearchableRun {
  const d = new Date(Date.UTC(2026, 11, 12 - daysAgo))
  const localDate = d.toISOString().slice(0, 10)
  const localTime = o.time ?? '08:00'
  return {
    id: `r${++n}`,
    startedAt: `${localDate}T${localTime}:00.000Z`,
    localDate,
    localTime,
    distanceM: distanceKm == null ? null : distanceKm * 1000,
    durationS: o.durationMin ? o.durationMin * 60 : distanceKm ? distanceKm * 330 : null,
    name: o.name ?? null,
  }
}

describe('pickRun: distance', () => {
  it('returns the latest run within the match margin of the distance asked', () => {
    const latest = run(10.1, 2)
    const r = pickRun([run(10.0, 9), latest, run(5, 1)], q({ distanceM: 10000 }))
    expect(r).toMatchObject({ kind: 'single', match: 'exact', why: 'within_margin' })
    expect(r.kind === 'single' && r.run.id).toBe(latest.id)
  })

  it('lists 9.5 km and 10.5 km latest first when asked for a 10 km run', () => {
    const a = run(9.5, 3)
    const b = run(10.5, 8)
    const r = pickRun([b, a], q({ distanceM: 10000 }))
    expect(r.kind).toBe('ambiguous')
    expect(r.kind === 'ambiguous' && r.candidates.map((c) => c.id)).toEqual([a.id, b.id])
  })

  it('lists a more recent loose run together with an older exact run', () => {
    const loose = run(9.5, 1)
    const exact = run(10.0, 6)
    const r = pickRun([exact, loose], q({ distanceM: 10000 }))
    expect(r.kind === 'ambiguous' && r.candidates.map((c) => c.id)).toEqual([loose.id, exact.id])
  })

  it('returns the latest when the two latest fitting runs are about the same distance', () => {
    const latest = run(9.5, 2)
    const r = pickRun([run(9.55, 5), latest, run(10.5, 12)], q({ distanceM: 10000 }))
    expect(r).toMatchObject({ kind: 'single', match: 'approximate', why: 'similar_to_next' })
    expect(r.kind === 'single' && r.run.id).toBe(latest.id)
  })

  it('returns a single loose run as approximate', () => {
    const only = run(9.4, 4)
    const r = pickRun([only, run(3, 1)], q({ distanceM: 10000 }))
    expect(r).toMatchObject({ kind: 'single', match: 'approximate', why: 'only_fit' })
  })

  it('finds the marathon a month ago, not the 7 km run last week', () => {
    const marathon = run(42.3, 30, { name: 'Marathon de Paris' })
    const r = pickRun([run(7, 3), run(7.2, 10), marathon], q({ distanceM: 42195 }))
    expect(r.kind === 'single' && r.run.id).toBe(marathon.id)
  })

  it('does not return a run far from the distance: it gives the closest runs', () => {
    const near = run(30, 20)
    const far = run(7, 2)
    const mid = run(21, 9)
    const r = pickRun([far, near, mid], q({ distanceM: 42195 }))
    expect(r.kind).toBe('none')
    expect(r.kind === 'none' && r.nearest.map((x) => x.id)).toEqual([near.id, mid.id, far.id])
  })

  it('ignores runs without a distance when a distance is asked', () => {
    const r = pickRun([run(null, 1), run(10, 5)], q({ distanceM: 10000 }))
    expect(r.kind === 'single' && r.run.distanceM).toBe(10000)
  })
})

describe('pickRun: duration, name, time', () => {
  it('matches a duration', () => {
    const r = pickRun([run(8, 1, { durationMin: 60 }), run(9, 4, { durationMin: 45.5 })], q({ durationS: 45 * 60 }))
    expect(r).toMatchObject({ kind: 'single', match: 'exact' })
    expect(r.kind === 'single' && r.run.durationS).toBe(45.5 * 60)
  })

  it('needs both distance and duration to fit when both are asked', () => {
    const r = pickRun([run(10, 1, { durationMin: 80 }), run(10, 4, { durationMin: 50 })], q({ distanceM: 10000, durationS: 50 * 60 }))
    expect(r.kind === 'single' && r.run.durationS).toBe(50 * 60)
  })

  it('filters by name, ignoring case and accents', () => {
    const m = run(42.2, 30, { name: 'Marathón de Paris' })
    const r = pickRun([run(10, 1, { name: 'Morning run' }), m], q({ text: 'marathon' }))
    expect(r).toMatchObject({ kind: 'single' })
    expect(r.kind === 'single' && r.run.id).toBe(m.id)
  })

  it('lists several named runs of different sizes, and picks the latest when the two latest are alike', () => {
    const a = run(42.2, 10, { name: 'Marathon A' })
    const b = run(21.1, 40, { name: 'Marathon B' })
    expect(pickRun([a, b], q({ text: 'marathon' })).kind).toBe('ambiguous')
    const c = run(42.1, 100, { name: 'Marathon C' })
    const r = pickRun([a, c], q({ text: 'marathon' }))
    expect(r).toMatchObject({ kind: 'single', why: 'similar_to_next' })
    expect(r.kind === 'single' && r.run.id).toBe(a.id)
  })

  it('filters by time of day and start time', () => {
    const am = run(10, 2, { time: '07:15' })
    const pm = run(10, 3, { time: '18:30' })
    expect(pickRun([pm, am], q({ timeOfDay: 'morning' }))).toMatchObject({ kind: 'single' })
    expect(pickRun([pm, am], q({ timeOfDay: 'evening' })).kind === 'single').toBe(true)
    expect(pickRun([pm, am], q({ startTime: '18:00' }))).toMatchObject({ kind: 'single' })
    expect(pickRun([pm, am], q({ startTime: '12:00' })).kind).toBe('none')
    expect(pickRun([run(5, 1, { time: '23:30' }), run(5, 2, { time: '03:00' })], q({ timeOfDay: 'night' })).kind).toBe('ambiguous')
  })

  it('filters by date range', () => {
    const inRange = run(10, 20)
    const r = pickRun([run(10, 2), inRange], q({ dateFrom: inRange.localDate, dateTo: inRange.localDate }))
    expect(r.kind === 'single' && r.run.id).toBe(inRange.id)
  })
})

describe('pickRun: no description, or one date', () => {
  it('returns the latest run when nothing is asked, whatever the input order', () => {
    const latest = run(3, 1)
    const r = pickRun([run(10, 7), latest, run(5, 3)], EMPTY)
    expect(r).toMatchObject({ kind: 'single', why: 'latest' })
    expect(r.kind === 'single' && r.run.id).toBe(latest.id)
  })

  it('always lists two runs on the same day, even of the same distance', () => {
    const r = pickRun([run(10, 4, { time: '07:00' }), run(10, 4, { time: '18:00' }), run(5, 1)], q({ date: run(10, 4).localDate }))
    expect(r.kind).toBe('ambiguous')
    expect(r.kind === 'ambiguous' && r.candidates.map((c) => c.localTime)).toEqual(['18:00', '07:00'])
  })

  it('says none for an empty list or an empty day', () => {
    expect(pickRun([], EMPTY).kind).toBe('none')
    expect(pickRun([run(10, 1)], q({ date: '2020-01-01' })).kind).toBe('none')
  })

  it('lists at most 5 candidates', () => {
    const many = Array.from({ length: 9 }, (_, i) => run(9.4 + (i % 2) * 1.2, i + 1))
    const r = pickRun(many, q({ distanceM: 10000 }))
    expect(r.kind === 'ambiguous' && r.candidates).toHaveLength(5)
  })
})
