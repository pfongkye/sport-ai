import { describe, it, expect } from 'vitest'
import { classifyDayType, dailyTargets, slotTargets, DEFAULT_WEIGHT_KG } from './day-type'

const min = (m: number) => m * 60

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

describe('dailyTargets', () => {
  it('scales carbs with day type', () => {
    const rest = dailyTargets('rest')
    const long = dailyTargets('long')
    expect(long.carbs_g).toBeGreaterThan(dailyTargets('quality').carbs_g)
    expect(dailyTargets('quality').carbs_g).toBeGreaterThan(rest.carbs_g)
  })
  it('strength has the highest protein per kg', () => {
    expect(dailyTargets('strength').protein_g).toBeGreaterThan(dailyTargets('long').protein_g)
  })
  it('scales by weight and defaults on missing or absurd weight', () => {
    expect(dailyTargets('easy', 80).carbs_g).toBe(400)
    expect(dailyTargets('easy', null)).toEqual(dailyTargets('easy', DEFAULT_WEIGHT_KG))
    expect(dailyTargets('easy', 5)).toEqual(dailyTargets('easy'))
  })
  it('kcal matches the macros', () => {
    const t = dailyTargets('quality', 65)
    expect(t.kcal).toBe(t.carbs_g * 4 + t.protein_g * 4 + t.fat_g * 9)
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
  it('shares sum to 1 and macros roughly sum to the daily total', () => {
    for (const dt of ['rest', 'easy', 'quality', 'long', 'strength'] as const) {
      const slots = slotTargets(dt, 72)
      expect(slots.reduce((s, x) => s + x.share, 0)).toBeCloseTo(1, 5)
      const carbs = slots.reduce((s, x) => s + x.macros.carbs_g, 0)
      expect(Math.abs(carbs - dailyTargets(dt, 72).carbs_g)).toBeLessThanOrEqual(2)
    }
  })
})
