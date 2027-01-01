import { describe, it, expect } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { fr } from '@/lib/i18n/dictionaries/fr'
import {
  ageYears,
  dailyMacroRanges,
  ENERGY_AVAILABILITY_REFERENCE_POINTS,
  FORMULA_IDS,
  energyAvailability,
  estimatedVo2maxFromRace,
  HR_ZONE_BOUNDS,
  type FormulaId,
  hrZones,
  maxHrTanaka,
  raceTimeForEstimatedVo2max,
  restingEnergy,
  riegelTime,
  runningEnergyNet,
} from './formulas'

const within = (actual: number, expected: number, tol: number) =>
  expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(tol)

describe('ageYears', () => {
  it('counts completed years as of the given date', () => {
    expect(ageYears('1990-06-15', '2024-06-14')).toBe(33)
    expect(ageYears('1990-06-15', '2024-06-15')).toBe(34)
    expect(ageYears('1990-06-15', '2025-01-01')).toBe(34)
  })
  it('returns null for a missing, malformed or future date of birth', () => {
    expect(ageYears(null, '2024-01-01')).toBeNull()
    expect(ageYears(undefined, '2024-01-01')).toBeNull()
    expect(ageYears('1990-13-01', '2024-01-01')).toBeNull()
    expect(ageYears('1990-02-30', '2024-01-01')).toBeNull()
    expect(ageYears('15/06/1990', '2024-01-01')).toBeNull()
    expect(ageYears('2030-01-01', '2024-01-01')).toBeNull()
    expect(ageYears('1990-01-01', 'nope')).toBeNull()
  })
})

describe('formula ids', () => {
  const results = [
    maxHrTanaka('1984-01-01', '2024-01-01'),
    hrZones(190, 50),
    hrZones(190),
    restingEnergy({ weightKg: 70, bodyFatPct: 15 }),
    restingEnergy({ weightKg: 70, heightCm: 175, ageYears: 30, gender: 'male' }),
    runningEnergyNet(70, 10),
    energyAvailability({ intakeKcal: 3000, exerciseKcal: 800, weightKg: 70, bodyFatPct: 15 }),
    dailyMacroRanges(70, 'moderate'),
    riegelTime(5000, 1200, 10000),
    estimatedVo2maxFromRace(5000, 1200),
    raceTimeForEstimatedVo2max(50, 5000),
  ]

  it('gives every result an id that is in FORMULA_IDS', () => {
    for (const r of results) expect(FORMULA_IDS).toContain(r!.formulaId)
  })
  it('uses every id at least once', () => {
    expect(new Set(results.map((r) => r!.formulaId))).toEqual(new Set(FORMULA_IDS))
  })
  it('has an English dictionary name equal to the English formula string', () => {
    for (const r of results) {
      expect(en[`athleteValues.formula.${r!.formulaId}` as keyof typeof en]).toBe(r!.formula)
    }
  })
  it('has a French name for every id, different from the English string', () => {
    for (const id of FORMULA_IDS as readonly FormulaId[]) {
      const key = `athleteValues.formula.${id}` as keyof typeof fr
      expect(fr[key]).toBeTruthy()
      expect(fr[key]).not.toBe(en[key as keyof typeof en])
    }
  })
  it('writes the French Tanaka name with a decimal comma and a space before the colon', () => {
    expect(fr['athleteValues.formula.tanaka_max_hr']).toBe('Tanaka 2001 : 208 − 0,7 × âge')
  })
})

describe('maxHrTanaka', () => {
  it('computes 208 − 0.7 × age and labels it an estimate', () => {
    const r = maxHrTanaka('1984-01-01', '2024-01-01')
    expect(r).not.toBeNull()
    expect(r!.bpm).toBe(180) // age 40
    expect(r!.kind).toBe('estimate')
    expect(r!.inputs).toEqual({ ageYears: 40 })
    expect(r!.formula).toContain('Tanaka')
    expect(r!.formulaId).toBe('tanaka_max_hr')
    expect(r!.source).toContain('2001')
  })
  it('is unknown without a date of birth', () => {
    expect(maxHrTanaka(null, '2024-01-01')).toBeNull()
  })
})

describe('hrZones', () => {
  it('uses Karvonen when resting HR is known', () => {
    const r = hrZones(190, 50)!
    expect(r.method).toBe('karvonen')
    expect(r.inputs).toEqual({ maxHr: 190, restingHr: 50 })
    expect(r.zones).toHaveLength(HR_ZONE_BOUNDS.length)
    // 50 + 0.5 × 140 = 120 ; 50 + 0.6 × 140 = 134
    expect(r.zones[0]).toEqual({ zone: 1, minBpm: 120, maxBpm: 134 })
    // last zone ends at max HR
    expect(r.zones[4].maxBpm).toBe(190)
  })
  it('uses % of max HR without resting HR', () => {
    const r = hrZones(200)!
    expect(r.method).toBe('percent_max_hr')
    expect(r.inputs.restingHr).toBeNull()
    expect(r.zones[0]).toEqual({ zone: 1, minBpm: 100, maxBpm: 120 })
    expect(r.zones[4]).toEqual({ zone: 5, minBpm: 180, maxBpm: 200 })
  })
  it('falls back to % of max HR when resting HR is not below max HR', () => {
    expect(hrZones(190, 190)!.method).toBe('percent_max_hr')
    expect(hrZones(190, null)!.method).toBe('percent_max_hr')
  })
  it('zones are contiguous and ascending', () => {
    const z = hrZones(185, 55)!.zones
    for (let i = 1; i < z.length; i++) expect(z[i].minBpm).toBe(z[i - 1].maxBpm)
  })
  it('is unknown without max HR', () => {
    expect(hrZones(null)).toBeNull()
    expect(hrZones(undefined, 50)).toBeNull()
    expect(hrZones(0)).toBeNull()
  })
})

describe('restingEnergy', () => {
  const base = { weightKg: 70, heightCm: 175, ageYears: 30 }
  // 10×70 + 6.25×175 − 5×30 = 700 + 1093.75 − 150 = 1643.75
  it('male constant is +5, female constant is −161', () => {
    expect(restingEnergy({ ...base, gender: 'male' })!.range).toEqual({ min: 1648.8, max: 1648.8 })
    expect(restingEnergy({ ...base, gender: 'female' })!.range).toEqual({
      min: 1482.8,
      max: 1482.8,
    })
  })
  it('returns a range with both constants for other and unspecified', () => {
    for (const gender of ['other', 'unspecified'] as const) {
      const r = restingEnergy({ ...base, gender })!
      expect(r.range).toEqual({ min: 1482.8, max: 1648.8 })
      expect(r.inputs.constant).toBe('both')
    }
    expect(restingEnergy({ ...base })!.inputs.constant).toBe('both')
  })
  it('uses the explicit calcConstant for other and unspecified', () => {
    const r = restingEnergy({ ...base, gender: 'other', calcConstant: 'female' })!
    expect(r.range).toEqual({ min: 1482.8, max: 1482.8 })
    expect(r.inputs.constant).toBe('female')
  })
  it('ignores calcConstant when gender is female or male', () => {
    expect(
      restingEnergy({ ...base, gender: 'male', calcConstant: 'female' })!.inputs.constant
    ).toBe('male')
  })
  it('uses Cunningham 1991 when body fat is known, whatever the gender', () => {
    // FFM = 70 × 0.8 = 56 ; 370 + 21.6 × 56 = 1579.6
    const r = restingEnergy({ weightKg: 70, bodyFatPct: 20, gender: 'other' })!
    expect(r.range).toEqual({ min: 1579.6, max: 1579.6 })
    expect(r.formula).toContain('Cunningham 1991')
    expect(r.formulaId).toBe('cunningham_ffm')
    expect(r.inputs.constant).toBeNull()
    expect(r.kind).toBe('estimate')
  })
  it('is unknown when an input is missing', () => {
    expect(restingEnergy({ weightKg: 70, heightCm: 175, gender: 'male' })).toBeNull()
    expect(restingEnergy({ weightKg: 70, ageYears: 30, gender: 'male' })).toBeNull()
    expect(restingEnergy({ weightKg: 0, heightCm: 175, ageYears: 30 })).toBeNull()
    expect(restingEnergy({ weightKg: 70, bodyFatPct: 100 })).toBeNull()
  })
})

describe('runningEnergyNet', () => {
  it('is about 1 kcal × kg × km', () => {
    const r = runningEnergyNet(70, 10)!
    expect(r.netKcal).toBe(700)
    expect(r.formula).toContain('Net')
    expect(r.source).toContain('Margaria')
  })
  it('is unknown for missing or negative input', () => {
    expect(runningEnergyNet(null, 10)).toBeNull()
    expect(runningEnergyNet(70, -1)).toBeNull()
    expect(runningEnergyNet(0, 10)).toBeNull()
  })
})

describe('energyAvailability', () => {
  it('matches the ACSM/AND/DC 2016 worked example: 39.6', () => {
    const r = energyAvailability({
      weightKg: 60,
      bodyFatPct: 20,
      intakeKcal: 2400,
      exerciseKcal: 500,
    })!
    expect(r.kcalPerKgFfm).toBeCloseTo(39.6, 1)
    expect(Math.round(r.kcalPerKgFfm * 10) / 10).toBe(39.6)
    expect(r.inputs.ffmKg).toBeCloseTo(48, 10)
  })
  it('carries the 45 and 30 reference points and no verdict', () => {
    const r = energyAvailability({
      weightKg: 60,
      bodyFatPct: 20,
      intakeKcal: 1500,
      exerciseKcal: 500,
    })!
    expect(r.referencePoints).toEqual({ energyBalance: 45, impairedFunctionBelow: 30 })
    expect(ENERGY_AVAILABILITY_REFERENCE_POINTS.energyBalance).toBe(45)
    const keys = Object.keys(r)
    for (const k of keys) expect(k).not.toMatch(/verdict|pass|fail|status|low|adequate|ok/i)
  })
  it('is unknown when an input is missing or impossible', () => {
    expect(
      energyAvailability({ weightKg: 60, bodyFatPct: null, intakeKcal: 2400, exerciseKcal: 500 })
    ).toBeNull()
    expect(
      energyAvailability({ weightKg: 60, bodyFatPct: 20, intakeKcal: undefined, exerciseKcal: 500 })
    ).toBeNull()
    expect(
      energyAvailability({ weightKg: 60, bodyFatPct: 100, intakeKcal: 2400, exerciseKcal: 500 })
    ).toBeNull()
  })
})

describe('dailyMacroRanges', () => {
  it('gives carbohydrate grams for each training load (Table 2 ranges)', () => {
    expect(dailyMacroRanges(70, 'light')!.carbsG).toEqual({ min: 210, max: 350 })
    expect(dailyMacroRanges(70, 'moderate')!.carbsG).toEqual({ min: 350, max: 490 })
    expect(dailyMacroRanges(70, 'high')!.carbsG).toEqual({ min: 420, max: 700 })
    expect(dailyMacroRanges(70, 'very_high')!.carbsG).toEqual({ min: 560, max: 840 })
  })
  it('gives protein 1.2–2.0 g/kg and fat 20–35% of energy', () => {
    const r = dailyMacroRanges(60, 'moderate')!
    expect(r.proteinG).toEqual({ min: 72, max: 120 })
    expect(r.fatPctOfEnergy).toEqual({ min: 20, max: 35 })
    expect(r.kind).toBe('estimate')
  })
  it('is unknown without weight or load', () => {
    expect(dailyMacroRanges(null, 'light')).toBeNull()
    expect(dailyMacroRanges(70, null)).toBeNull()
    expect(dailyMacroRanges(-1, 'light')).toBeNull()
  })
})

describe('riegelTime', () => {
  it('scales time with distance^1.06', () => {
    const r = riegelTime(5000, 1200, 10000)!
    expect(r.timeS).toBeCloseTo(1200 * 2 ** 1.06, 6)
    expect(riegelTime(5000, 1200, 5000)!.timeS).toBeCloseTo(1200, 8)
  })
  it('is unknown for non-positive input', () => {
    expect(riegelTime(0, 1200, 10000)).toBeNull()
    expect(riegelTime(5000, -1, 10000)).toBeNull()
  })
})

describe('Daniels-Gilbert race equivalence', () => {
  // Spot values from a published table of unknown provenance (see references.md), 0.3% tolerance.
  const cases: [number, number, number][] = [
    [50, 5000, 1197], // 19:57
    [50, 42195, 11449], // 3:10:49
    [40, 10000, 3003], // 50:03
    [60, 42195, 9805], // 2:43:25
    [30, 42195, 17357], // 4:49:17
  ]
  it.each(cases)('value %d over %d m is about %d s', (value, distance, seconds) => {
    within(raceTimeForEstimatedVo2max(value, distance)!.timeS, seconds, 0.003)
  })
  it('5 km in 19:57 gives about 49.95', () => {
    expect(estimatedVo2maxFromRace(5000, 1197)!.value).toBeCloseTo(49.95, 1)
  })
  it('the inverse round-trips', () => {
    const t = raceTimeForEstimatedVo2max(45, 10000)!.timeS
    expect(estimatedVo2maxFromRace(10000, t)!.value).toBeCloseTo(45, 6)
  })
  it('a faster race gives a higher value', () => {
    expect(estimatedVo2maxFromRace(5000, 1100)!.value).toBeGreaterThan(
      estimatedVo2maxFromRace(5000, 1200)!.value
    )
  })
  it('is unknown for invalid input or an unreachable value', () => {
    expect(estimatedVo2maxFromRace(0, 1200)).toBeNull()
    expect(estimatedVo2maxFromRace(5000, 0)).toBeNull()
    expect(raceTimeForEstimatedVo2max(0, 5000)).toBeNull()
    expect(raceTimeForEstimatedVo2max(1e6, 5000)).toBeNull()
  })
  it('labels results as estimates with formula and source', () => {
    const r = estimatedVo2maxFromRace(5000, 1197)!
    expect(r.kind).toBe('estimate')
    expect(r.formula).toContain('Daniels-Gilbert')
    expect(r.source).toContain('1979')
  })
})
