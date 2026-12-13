import { describe, it, expect } from 'vitest'
import {
  DISTANCE_BANDS_KM,
  DISTANCE_EVENTS,
  DISTANCE_EVENT_IDS,
  DURATION_BANDS_MIN,
  distanceMarginsM,
  durationMarginsS,
  eventDistanceKm,
} from './search-margins'
import { pickRun, type RunQuery, type SearchableRun } from './search'

const EMPTY: RunQuery = { distanceM: null, durationS: null, text: null, date: null, dateFrom: null, dateTo: null, timeOfDay: null, startTime: null }
const km = (d: number, daysAgo = 1): SearchableRun => ({
  id: `r-${d}-${daysAgo}`,
  startedAt: `2026-12-${String(12 - daysAgo).padStart(2, '0')}T08:00:00.000Z`,
  localDate: `2026-12-${String(12 - daysAgo).padStart(2, '0')}`,
  localTime: '08:00',
  distanceM: d * 1000,
  durationS: d * 330,
  name: null,
})

describe('margin tables', () => {
  it('pins the values that decide what fits (change them on purpose)', () => {
    const rows = [5, 10, 21.0975, 42.195].map((d) => {
      const m = distanceMarginsM(d * 1000)
      return [d, m.match / 1000, m.fit / 1000]
    })
    expect(rows).toEqual([
      [5, 0.15, 0.4],
      [10, 0.25, 0.7],
      [21.0975, 0.4, 1.2],
      [42.195, 1, 3],
    ])
    expect([20, 45, 75, 120, 240].map((m) => [m, durationMarginsS(m * 60).match / 60, durationMarginsS(m * 60).fit / 60])).toEqual([
      [20, 1, 3],
      [45, 2, 5],
      [75, 3, 10],
      [120, 5, 15],
      [240, 8, 25],
    ])
  })

  it('uses the band that contains the value, including its upper edge', () => {
    expect(distanceMarginsM(3000).match).toBe(100)
    expect(distanceMarginsM(3001).match).toBe(150)
    expect(distanceMarginsM(12000).match).toBe(250)
    expect(distanceMarginsM(12001).match).toBe(400)
    expect(distanceMarginsM(200_000).fit).toBe(6000)
    expect(durationMarginsS(45 * 60).match).toBe(120)
    expect(durationMarginsS(45 * 60 + 1).match).toBe(180)
  })

  it('has ordered bands, a match margin smaller than the fit margin, and a final catch-all band', () => {
    for (const bands of [DISTANCE_BANDS_KM, DURATION_BANDS_MIN]) {
      for (let i = 1; i < bands.length; i++) {
        expect(bands[i].upTo).toBeGreaterThan(bands[i - 1].upTo)
        expect(bands[i].match).toBeGreaterThanOrEqual(bands[i - 1].match)
        expect(bands[i].fit).toBeGreaterThanOrEqual(bands[i - 1].fit)
      }
      for (const b of bands) expect(b.fit).toBeGreaterThan(b.match)
      expect(bands[bands.length - 1].upTo).toBe(Infinity)
    }
  })

  it('maps race names to their official distances', () => {
    expect(DISTANCE_EVENT_IDS).toEqual(['5k', '10k', '15k', '10_miles', 'half_marathon', 'marathon', '50k'])
    expect(eventDistanceKm('marathon')).toBe(42.195)
    expect(eventDistanceKm('half_marathon')).toBe(21.0975)
    expect(eventDistanceKm('10_miles')).toBeCloseTo(16.09, 2)
    expect(eventDistanceKm('parkrun')).toBeNull()
    expect(eventDistanceKm(null)).toBeNull()
    expect(new Set(DISTANCE_EVENTS.map((e) => e.id)).size).toBe(DISTANCE_EVENTS.length)
  })
})

describe('pickRun at the margin edges', () => {
  const ask = (d: number) => ({ ...EMPTY, distanceM: d * 1000 })

  it('10 km: 10.25 matches, 10.3 only fits, 10.7 fits, 10.75 does not', () => {
    expect(pickRun([km(10.25)], ask(10))).toMatchObject({ kind: 'single', match: 'exact' })
    expect(pickRun([km(10.3)], ask(10))).toMatchObject({ kind: 'single', match: 'approximate' })
    expect(pickRun([km(10.7)], ask(10))).toMatchObject({ kind: 'single', match: 'approximate' })
    expect(pickRun([km(10.75)], ask(10)).kind).toBe('none')
    expect(pickRun([km(9.75)], ask(10))).toMatchObject({ match: 'exact' })
    expect(pickRun([km(9.25)], ask(10)).kind).toBe('none')
  })

  it('marathon: a watch reading 43.0 km is the marathon, 7 km and 21 km are not', () => {
    expect(pickRun([km(7, 2), km(43.0, 30)], ask(42.195))).toMatchObject({ kind: 'single', match: 'exact' })
    expect(pickRun([km(21.1, 5)], ask(42.195)).kind).toBe('none')
  })

  it('two latest runs count as the same size within the match margin of the first', () => {
    // 10 km band: 0.25 km
    expect(pickRun([km(9.5, 1), km(9.74, 5)], ask(10))).toMatchObject({ kind: 'single', why: 'similar_to_next' })
    expect(pickRun([km(9.5, 1), km(9.76, 5)], ask(10)).kind).toBe('ambiguous')
  })

  it('duration: 45 min matches within 2 min, fits within 5 min', () => {
    const d = (min: number): SearchableRun => ({ ...km(9), durationS: min * 60 })
    const q = { ...EMPTY, durationS: 45 * 60 }
    expect(pickRun([d(47)], q)).toMatchObject({ match: 'exact' })
    expect(pickRun([d(47.5)], q)).toMatchObject({ match: 'approximate' })
    expect(pickRun([d(50)], q)).toMatchObject({ match: 'approximate' })
    expect(pickRun([d(50.5)], q).kind).toBe('none')
  })
})
