import { describe, it, expect } from 'vitest'
import {
  POPULATION_BMI,
  estimatedWeightFromPopulation,
  populationDatasetForLocale,
} from './population-weight'

const est = (o: Partial<Parameters<typeof estimatedWeightFromPopulation>[0]>) =>
  estimatedWeightFromPopulation({
    gender: 'male',
    heightCm: 175,
    ageYears: 35,
    dataset: 'esteban_2015',
    ...o,
  })

describe('POPULATION_BMI', () => {
  it('holds the published means (BEH 2017 no. 13 p. 236; Vital Health Stat 3 no. 50 Table 10)', () => {
    expect(POPULATION_BMI.esteban_2015.rows).toEqual([{ minAge: 18, maxAge: 74, male: 26.0, female: 25.7 }])
    expect(POPULATION_BMI.nhanes_2021_2023.rows.map((r) => [r.minAge, r.male, r.female])).toEqual([
      [20, 27.8, 28.0],
      [30, 29.5, 30.5],
      [40, 30.5, 30.7],
      [50, 30.2, 31.4],
      [60, 29.2, 30.1],
      [70, 29.4, 29.5],
      [80, 27.8, 27.7],
    ])
  })

  it('NHANES age groups are contiguous from 20 with an open last group', () => {
    const rows = POPULATION_BMI.nhanes_2021_2023.rows
    rows.slice(1).forEach((r, i) => expect(r.minAge).toBe((rows[i].maxAge as number) + 1))
    expect(rows.at(-1)!.maxAge).toBeNull()
  })
})

describe('populationDatasetForLocale', () => {
  it('French interface uses ESTEBAN, everything else NHANES', () => {
    expect(populationDatasetForLocale('fr')).toBe('esteban_2015')
    expect(populationDatasetForLocale('en')).toBe('nhanes_2021_2023')
    expect(populationDatasetForLocale(undefined)).toBe('nhanes_2021_2023')
    expect(populationDatasetForLocale(null)).toBe('nhanes_2021_2023')
  })
})

describe('estimatedWeightFromPopulation', () => {
  it('ESTEBAN man 1.75 m: 26.0 x 1.75^2 = 79.6 kg', () => {
    expect(est({})).toMatchObject({
      rangeKg: { min: 79.6, max: 79.6 },
      bmi: { min: 26, max: 26 },
      sexBasis: 'male',
      ageGroup: { min: 18, max: 74 },
      heightCm: 175,
    })
  })

  it('ESTEBAN woman 1.65 m: 25.7 x 1.65^2 = 70.0 kg', () => {
    expect(est({ gender: 'female', heightCm: 165 })?.rangeKg).toEqual({ min: 70, max: 70 })
  })

  it('NHANES uses the 10-year group: man 35 at 1.75 m is 29.5 x 3.0625 = 90.3 kg', () => {
    expect(est({ dataset: 'nhanes_2021_2023' })).toMatchObject({
      rangeKg: { min: 90.3, max: 90.3 },
      ageGroup: { min: 30, max: 39 },
    })
  })

  it('NHANES 80 and older is the open group', () => {
    expect(est({ dataset: 'nhanes_2021_2023', ageYears: 92, gender: 'female', heightCm: 160 })).toMatchObject({
      bmi: { min: 27.7, max: 27.7 },
      ageGroup: { min: 80, max: null },
      rangeKg: { min: 70.9, max: 70.9 },
    })
  })

  it.each(['other', 'unspecified', null, undefined] as const)(
    'gender %s gives the range between the female and male values',
    (gender) => {
      // ESTEBAN at 1.65 m: women 25.7 -> 70.0, men 26.0 -> 70.8
      expect(est({ gender, heightCm: 165 })).toMatchObject({
        sexBasis: 'both',
        bmi: { min: 25.7, max: 26 },
        rangeKg: { min: 70, max: 70.8 },
      })
    }
  )

  it('orders the range when men have the higher value (NHANES 80+: men 27.8, women 27.7)', () => {
    expect(est({ dataset: 'nhanes_2021_2023', ageYears: 85, gender: 'other' })?.bmi).toEqual({ min: 27.7, max: 27.8 })
  })

  it('outside the survey ages there is no estimate', () => {
    expect(est({ ageYears: 17 })).toBeNull()
    expect(est({ ageYears: 75 })).toBeNull()
    expect(est({ dataset: 'nhanes_2021_2023', ageYears: 19 })).toBeNull()
    expect(est({ dataset: 'nhanes_2021_2023', ageYears: 20 })).not.toBeNull()
    expect(est({ ageYears: 18 })).not.toBeNull()
    expect(est({ ageYears: 74 })).not.toBeNull()
  })

  it('without height or age, or with a height outside the stored bounds, there is no estimate', () => {
    expect(est({ heightCm: null })).toBeNull()
    expect(est({ heightCm: undefined })).toBeNull()
    expect(est({ heightCm: Number.NaN })).toBeNull()
    expect(est({ heightCm: 99 })).toBeNull()
    expect(est({ heightCm: 251 })).toBeNull()
    expect(est({ ageYears: null })).toBeNull()
    expect(est({ ageYears: 30.5 })).toBeNull()
  })

  it('carries the source of the dataset used', () => {
    expect(est({})?.source).toContain('Bull Epidémiol Hebd. 2017;(13)')
    expect(est({ dataset: 'nhanes_2021_2023' })?.source).toContain('Vital Health Stat 3. 2025;(50), Table 10')
  })
})
