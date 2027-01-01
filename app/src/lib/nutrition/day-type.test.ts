import { describe, it, expect } from 'vitest'
import {
  classifyDayType,
  dailyTargets,
  DAY_TYPE_LOAD,
  rankingTarget,
  slotTargets,
  usableWeightKg,
} from './day-type'

import { estimatedWeightFromPopulation } from '@/lib/athlete/population-weight'

const min = (m: number) => m * 60
const esteban = (gender: 'male' | 'other', heightCm = 175) =>
  estimatedWeightFromPopulation({ gender, heightCm, ageYears: 35, dataset: 'esteban_2015' })!

describe('classifyDayType', () => {
  it('no sessions or null is rest', () => {
    expect(classifyDayType([])).toBe('rest')
    expect(classifyDayType(null)).toBe('rest')
  })
  it('rest session type and skipped sessions are rest', () => {
    expect(classifyDayType([{ sport_type: 'run', session_type: 'rest' }])).toBe('rest')
    expect(
      classifyDayType([{ sport_type: 'run', session_type: 'long run', status: 'skipped' }])
    ).toBe('rest')
  })
  it('easy run is easy, also with no duration', () => {
    expect(
      classifyDayType([{ sport_type: 'run', session_type: 'easy', target_duration_s: min(40) }])
    ).toBe('easy')
    expect(classifyDayType([{ sport_type: 'run' }])).toBe('easy')
  })
  it('tempo, intervals, zone 4+ and football are quality', () => {
    expect(
      classifyDayType([{ sport_type: 'run', session_type: 'tempo', target_duration_s: min(50) }])
    ).toBe('quality')
    expect(classifyDayType([{ sport_type: 'run', session_type: 'Intervals' }])).toBe('quality')
    expect(classifyDayType([{ sport_type: 'cycle', target_hr_zone: 4 }])).toBe('quality')
    expect(classifyDayType([{ sport_type: 'football', target_duration_s: min(60) }])).toBe(
      'quality'
    )
  })
  it('long run label or long duration is long', () => {
    expect(classifyDayType([{ sport_type: 'run', session_type: 'long run' }])).toBe('long')
    expect(classifyDayType([{ sport_type: 'run', target_duration_s: min(80) }])).toBe('long')
    expect(classifyDayType([{ sport_type: 'cycle', target_duration_s: min(100) }])).toBe('easy')
    expect(classifyDayType([{ sport_type: 'cycle', target_duration_s: min(130) }])).toBe('long')
  })
  it('gym is strength, however long', () => {
    expect(classifyDayType([{ sport_type: 'gym', target_duration_s: min(60) }])).toBe('strength')
    expect(classifyDayType([{ sport_type: 'gym', target_duration_s: min(120) }])).toBe('strength')
  })
  it('multi-session days take the most demanding type', () => {
    expect(
      classifyDayType([
        { sport_type: 'gym', target_duration_s: min(45) },
        { sport_type: 'run', session_type: 'tempo' },
      ])
    ).toBe('quality')
    expect(
      classifyDayType([
        { sport_type: 'gym', target_duration_s: min(45) },
        { sport_type: 'run', session_type: 'easy', target_duration_s: min(30) },
      ])
    ).toBe('strength')
  })
  it('several short sessions add up to long', () => {
    expect(
      classifyDayType([
        { sport_type: 'run', session_type: 'easy', target_duration_s: min(60) },
        { sport_type: 'cycle', session_type: 'easy', target_duration_s: min(95) },
      ])
    ).toBe('long')
  })
})

describe('DAY_TYPE_LOAD', () => {
  it('maps each day type to an ACSM/AND/DC training load', () => {
    expect(DAY_TYPE_LOAD).toEqual({
      rest: 'light',
      easy: 'moderate',
      quality: 'high',
      long: 'high',
      strength: 'moderate',
    })
  })
})

describe('usableWeightKg', () => {
  it('accepts weights inside the stored-weight bounds and nothing else', () => {
    expect(usableWeightKg(70)).toBe(70)
    expect(usableWeightKg(25)).toBe(25)
    expect(usableWeightKg(250)).toBe(250)
    for (const bad of [null, undefined, 0, 24.9, 250.1, NaN, Infinity]) expect(usableWeightKg(bad)).toBeNull()
  })
})

describe('dailyTargets', () => {
  it('gives the table ranges per kg for each day type', () => {
    const perKg = (d: Parameters<typeof dailyTargets>[0]) => dailyTargets(d, 70).carbs.perKg
    expect(perKg('rest')).toEqual({ min: 3, max: 5 })
    expect(perKg('easy')).toEqual({ min: 5, max: 7 })
    expect(perKg('strength')).toEqual({ min: 5, max: 7 })
    expect(perKg('quality')).toEqual({ min: 6, max: 10 })
    expect(perKg('long')).toEqual({ min: 6, max: 10 })
  })
  it('protein is 1.2-2.0 g/kg and fat 20-35% of energy on every day type', () => {
    for (const d of ['rest', 'easy', 'quality', 'long', 'strength'] as const) {
      const t = dailyTargets(d, 70)
      expect(t.protein.perKg).toEqual({ min: 1.2, max: 2 })
      expect(t.fatPctOfEnergy).toEqual({ min: 20, max: 35 })
      expect(t.formulaId).toBe('daily_macro_ranges')
    }
  })
  it('computes grams from the weight', () => {
    const t = dailyTargets('easy', 80)
    expect(t.weightKg).toBe(80)
    expect(t.carbs.grams).toEqual({ min: 400, max: 560 })
    expect(t.protein.grams).toEqual({ min: 96, max: 160 })
    const q = dailyTargets('quality', 65)
    expect(q.carbs.grams).toEqual({ min: 390, max: 650 })
  })
  it('has no grams and no invented weight when the weight is missing or unusable', () => {
    for (const w of [null, undefined, 0, 5, 300]) {
      const t = dailyTargets('easy', w)
      expect(t.weightKg).toBeNull()
      expect(t.carbs.grams).toBeNull()
      expect(t.protein.grams).toBeNull()
      expect(t.carbs.perKg).toEqual({ min: 5, max: 7 })
    }
  })
  it('has no fat grams or kcal field: there is no total energy figure', () => {
    const t = dailyTargets('long', 70) as unknown as Record<string, unknown>
    expect(t).not.toHaveProperty('fat')
    expect(t).not.toHaveProperty('kcal')
  })
})

describe('slotTargets', () => {
  it('rest day only has main', () => {
    expect(slotTargets('rest').map((s) => s.slot)).toEqual(['main'])
  })
  it('long day has all four slots in order', () => {
    expect(slotTargets('long').map((s) => s.slot)).toEqual(['pre', 'during', 'post', 'main'])
  })
  it('strength and quality have no during slot', () => {
    expect(slotTargets('strength').map((s) => s.slot)).toEqual(['pre', 'post', 'main'])
    expect(slotTargets('quality').map((s) => s.slot)).toEqual(['pre', 'post', 'main'])
  })
  it('shares sum to 1 and the slot ranges add up to the daily range', () => {
    for (const dt of ['rest', 'easy', 'quality', 'long', 'strength'] as const) {
      const slots = slotTargets(dt, 72)
      const daily = dailyTargets(dt, 72)
      expect(slots.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 5)
      const lo = slots.reduce((s, x) => s + x.carbs.grams!.min, 0)
      const hi = slots.reduce((s, x) => s + x.carbs.grams!.max, 0)
      expect(Math.abs(lo - daily.carbs.grams!.min)).toBeLessThanOrEqual(0.5)
      expect(Math.abs(hi - daily.carbs.grams!.max)).toBeLessThanOrEqual(0.5)
    }
  })
  it('slot ranges are per kg only without a weight', () => {
    for (const s of slotTargets('long', null)) {
      expect(s.carbs.grams).toBeNull()
      expect(s.protein.grams).toBeNull()
    }
    expect(slotTargets('rest', null)[0].carbs.perKg).toEqual({ min: 3, max: 5 })
  })
})

describe('rankingTarget', () => {
  it('is the centre of the slot gram ranges', () => {
    const main = slotTargets('rest', 70)[0]
    expect(rankingTarget(main)).toEqual({ carbs_g: 280, protein_g: 112 })
  })
  it('is null without a weight, so ranking never uses a guessed amount', () => {
    for (const s of slotTargets('long', null)) expect(rankingTarget(s)).toBeNull()
  })
})

describe('dailyTargets with a population estimate', () => {
  it('uses the estimate for the grams only when no weight is entered', () => {
    const t = dailyTargets('quality', null, esteban('male')) // 79.6 kg, 6-10 g/kg
    expect(t.weightKg).toBeNull()
    expect(t.weightBasis).toBe('estimate')
    expect(t.weightEstimate?.rangeKg).toEqual({ min: 79.6, max: 79.6 })
    expect(t.carbs.grams).toEqual({ min: 477.6, max: 796 })
    expect(t.protein.grams).toEqual({ min: 95.5, max: 159.2 })
  })
  it('an entered weight always wins over the estimate', () => {
    const t = dailyTargets('quality', 60, esteban('male'))
    expect(t.weightBasis).toBe('measured')
    expect(t.weightEstimate).toBeNull()
    expect(t.carbs.grams).toEqual({ min: 360, max: 600 })
  })
  it('a range estimate gives low end x lowest weight to high end x highest weight', () => {
    // ESTEBAN at 1.65 m, both sexes: 70.0-70.8 kg
    const t = dailyTargets('rest', null, esteban('other', 165))
    expect(t.carbs.grams).toEqual({ min: 210, max: 354 })
  })
  it('without weight and estimate the grams stay null', () => {
    const t = dailyTargets('rest', null, null)
    expect(t.weightBasis).toBeNull()
    expect(t.carbs.grams).toBeNull()
  })
  it('slot targets scale the estimated grams by the slot share', () => {
    const slots = slotTargets('long', null, esteban('male'))
    const main = slots.find((s) => s.slot === 'main')!
    expect(main.carbs.grams).toEqual({ min: 238.8, max: 398 })
    expect(rankingTarget(main)).not.toBeNull()
  })
})
