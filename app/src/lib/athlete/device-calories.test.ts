import { describe, it, expect } from 'vitest'
import {
  MAJORITY_SHARE,
  MIN_CLASSIFIED,
  TOLERANCE,
  classifyDeviceCalories,
  expectedActivityEnergy,
  metChoices,
  summarizeDeviceCalories,
} from './device-calories'

const REST_H = 60 // kcal/hour
const ride = (kmh: number, hours = 1) => ({
  sport_type: 'cycle',
  duration_s: hours * 3600,
  distance_m: kmh * 1000 * hours,
})

describe('MET mapping', () => {
  it.each([
    [15, '01010', 4.0],
    [18, '01020', 6.8],
    [21, '01030', 8.0],
    [24, '01040', 10.0],
    [30, '01050', 12.0],
    [35, '01060', 16.8],
  ])('cycling at %s km/h is code %s, MET %s', (kmh, code, met) => {
    const c = metChoices(ride(kmh))!
    expect(c).toHaveLength(1)
    expect(c[0]).toMatchObject({ code, met, status: 'secondary' })
    expect(c[0].pages.length).toBeGreaterThan(0)
  })
  it('switches band at the mph edges', () => {
    expect(metChoices(ride(16.08))![0].code).toBe('01010')
    expect(metChoices(ride(16.1))![0].code).toBe('01020')
    expect(metChoices(ride(32.2))![0].code).toBe('01060')
  })
  it('maps gym to 02054 (3.5) and football to two rows', () => {
    expect(metChoices({ sport_type: 'gym', duration_s: 3600, distance_m: null })![0]).toMatchObject({
      code: '02054',
      met: 3.5,
    })
    expect(
      metChoices({ sport_type: 'football', duration_s: 3600, distance_m: null })!.map((c) => c.met)
    ).toEqual([7.0, 9.5])
  })
  it('has no mapping for run, other, and cycling without a speed', () => {
    expect(metChoices({ sport_type: 'run', duration_s: 3600, distance_m: 10000 })).toBeNull()
    expect(metChoices({ sport_type: 'other', duration_s: 3600, distance_m: null })).toBeNull()
    expect(metChoices({ sport_type: 'cycle', duration_s: 3600, distance_m: null })).toBeNull()
    expect(metChoices({ sport_type: 'cycle', duration_s: null, distance_m: 20000 })).toBeNull()
  })
})

describe('expectedActivityEnergy', () => {
  it('gross = MET x kg x h, net = gross - resting, each widened by the tolerance', () => {
    // 1 h at 30 km/h, 70 kg: 12 x 70 = 840 gross, 780 net
    const e = expectedActivityEnergy(ride(30), 70, REST_H)!
    expect(TOLERANCE).toBe(0.3)
    expect(e.grossRange).toEqual({ low: 588, high: 1092 })
    expect(e.netRange).toEqual({ low: 546, high: 1014 })
    expect(e.metCode).toBe('01050')
    expect(e.source).toBe('compendium_2024_secondary')
  })
  it('scales with the duration', () => {
    const e = expectedActivityEnergy(ride(30, 2), 70, REST_H)!
    expect(e.grossRange.low).toBe(1176)
    expect(e.netRange.low).toBe(1092)
  })
  it('football spans both soccer rows', () => {
    const e = expectedActivityEnergy({ sport_type: 'football', duration_s: 3600, distance_m: null }, 70, REST_H)!
    expect(e.grossRange.low).toBe(Math.round(7 * 70 * 0.7 * 10) / 10)
    expect(e.grossRange.high).toBe(Math.round(9.5 * 70 * 1.3 * 10) / 10)
    expect(e.metCode).toBeNull()
  })
  it('net never goes below 0', () => {
    const e = expectedActivityEnergy({ sport_type: 'gym', duration_s: 3600, distance_m: null }, 20, 500)!
    expect(e.netRange).toEqual({ low: 0, high: 0 })
  })
  it('is null when an input is missing', () => {
    expect(expectedActivityEnergy(ride(30), null, REST_H)).toBeNull()
    expect(expectedActivityEnergy(ride(30), 70, undefined)).toBeNull()
    expect(expectedActivityEnergy({ ...ride(30), duration_s: 0 }, 70, REST_H)).toBeNull()
    expect(expectedActivityEnergy({ sport_type: 'other', duration_s: 3600, distance_m: null }, 70, REST_H)).toBeNull()
  })
})

describe('classifyDeviceCalories', () => {
  const e = expectedActivityEnergy(ride(30), 70, REST_H)! // gross 588..1092, net 546..1014
  const c = (kcal: number) => classifyDeviceCalories(kcal, e, REST_H)
  it('looks_total above the net band and inside the gross band', () => {
    expect(c(1014.1).result).toBe('looks_total')
    expect(c(1092).result).toBe('looks_total')
  })
  it('looks_active below the gross band and inside the net band', () => {
    expect(c(546).result).toBe('looks_active')
    expect(c(587.9).result).toBe('looks_active')
  })
  it('inconclusive inside both bands, including the edges 588 and 1014', () => {
    expect(c(588).result).toBe('inconclusive')
    expect(c(1014).result).toBe('inconclusive')
    expect(c(800).result).toBe('inconclusive')
  })
  it('inconclusive outside both bands', () => {
    expect(c(545.9).result).toBe('inconclusive')
    expect(c(1092.1).result).toBe('inconclusive')
    expect(c(0).result).toBe('inconclusive')
  })
  it('returns the numbers used', () => {
    expect(c(1050)).toMatchObject({
      deviceKcal: 1050,
      restingKcal: 60,
      grossRange: { low: 588, high: 1092 },
      netRange: { low: 546, high: 1014 },
      inGrossBand: true,
      inNetBand: false,
    })
  })
  it('the decisive slices are thin: under 10% of the expected value each', () => {
    let conclusive = 0
    let n = 0
    for (let k = 0; k <= 1400; k += 5) {
      n += 1
      if (c(k).result !== 'inconclusive') conclusive += 1
    }
    expect(conclusive / n).toBeLessThan(0.2)
  })
})

describe('summarizeDeviceCalories', () => {
  const list = (total: number, active: number, other = 0) => [
    ...Array(total).fill('looks_total'),
    ...Array(active).fill('looks_active'),
    ...Array(other).fill('inconclusive'),
  ]
  it('N is 5 and the majority share 0.75', () => {
    expect(MIN_CLASSIFIED).toBe(5)
    expect(MAJORITY_SHARE).toBe(0.75)
  })
  it('counts every class', () => {
    expect(summarizeDeviceCalories([...list(2, 1, 3), 'not_classifiable'])).toMatchObject({
      looksTotal: 2,
      looksActive: 1,
      inconclusive: 3,
      notClassifiable: 1,
      total: 7,
      summary: 'unclear',
    })
  })
  it('needs at least 5 classified activities', () => {
    expect(summarizeDeviceCalories(list(4, 0)).summary).toBe('unclear')
    expect(summarizeDeviceCalories(list(5, 0)).summary).toBe('mostly_total')
    expect(summarizeDeviceCalories(list(0, 5)).summary).toBe('mostly_active')
  })
  it('inconclusive activities do not count towards N', () => {
    expect(summarizeDeviceCalories(list(4, 0, 20)).summary).toBe('unclear')
  })
  it('needs a 75% majority of the classified ones', () => {
    expect(summarizeDeviceCalories(list(4, 1)).summary).toBe('mostly_total')
    expect(summarizeDeviceCalories(list(3, 2)).summary).toBe('unclear')
    expect(summarizeDeviceCalories(list(6, 2)).summary).toBe('mostly_total')
    expect(summarizeDeviceCalories(list(5, 3)).summary).toBe('unclear')
    expect(summarizeDeviceCalories(list(1, 4)).summary).toBe('mostly_active')
  })
  it('an empty list is unclear', () => {
    expect(summarizeDeviceCalories([])).toMatchObject({ total: 0, summary: 'unclear' })
  })
})
