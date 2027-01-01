/**
 * Estimated weight from a population mean BMI, for athletes who have not entered a weight.
 *
 * estimate = mean BMI of the athlete's group x height (m)^2. BMI is weight (kg) / height (m)^2, so
 * this reads the definition backwards. It is the average adult of that height, sex and age in the
 * survey population. It is never the athlete's weight, and athletes are often lighter.
 *
 * Datasets (measured weight and height in both surveys):
 * - `esteban_2015` (French interface): Verdot C, Torres M, Salanave B, Deschamps V. Corpulence des
 *   enfants et des adultes en France métropolitaine en 2015. Résultats de l'étude Esteban et
 *   évolution depuis 2006. Bull Epidémiol Hebd. 2017;(13):234-41, p. 236. Adults 18-74, mean BMI by
 *   sex only (the article gives no mean by age): men 26.0 [25.7-26.4], women 25.7 [25.2-26.1].
 * - `nhanes_2021_2023` (every other language): Fryar CD, Gu Q, Afful J, Carroll MD, Ogden CL.
 *   Anthropometric reference data for children and adults: United States, August 2021-August 2023.
 *   Vital Health Stat 3. 2025 Jun;(50):1-28, Table 10. Adults 20 and over, mean BMI by sex and
 *   10-year age group. Public domain.
 *
 * Gender `other`, `unspecified` or not entered: the estimate is the range between the female and the
 * male value. Outside the survey ages, or without height, age or a usable height: no estimate.
 * Pure: no I/O, no clock (the caller passes the age).
 */

import type { AthleteGender } from '@/types/database'
import { METRIC_BOUNDS } from './validate'
import type { NumberRange } from './formulas'

export type PopulationDataset = 'esteban_2015' | 'nhanes_2021_2023'

interface AgeRow {
  /** Inclusive. */
  minAge: number
  /** Inclusive; null = no upper limit. */
  maxAge: number | null
  male: number
  female: number
}

interface DatasetTable {
  rows: readonly AgeRow[]
  source: string
}

export const POPULATION_BMI: Record<PopulationDataset, DatasetTable> = {
  esteban_2015: {
    rows: [{ minAge: 18, maxAge: 74, male: 26.0, female: 25.7 }],
    source:
      'Verdot C et al. Corpulence des enfants et des adultes en France métropolitaine en 2015 (étude Esteban). Bull Epidémiol Hebd. 2017;(13):234-41.',
  },
  nhanes_2021_2023: {
    rows: [
      { minAge: 20, maxAge: 29, male: 27.8, female: 28.0 },
      { minAge: 30, maxAge: 39, male: 29.5, female: 30.5 },
      { minAge: 40, maxAge: 49, male: 30.5, female: 30.7 },
      { minAge: 50, maxAge: 59, male: 30.2, female: 31.4 },
      { minAge: 60, maxAge: 69, male: 29.2, female: 30.1 },
      { minAge: 70, maxAge: 79, male: 29.4, female: 29.5 },
      { minAge: 80, maxAge: null, male: 27.8, female: 27.7 },
    ],
    source:
      'Fryar CD et al. Anthropometric reference data for children and adults: United States, August 2021-August 2023. Vital Health Stat 3. 2025;(50), Table 10.',
  },
}

/** French interface: ESTEBAN. Every other language: NHANES. */
export function populationDatasetForLocale(locale: string | null | undefined): PopulationDataset {
  return locale === 'fr' ? 'esteban_2015' : 'nhanes_2021_2023'
}

export interface PopulationWeightEstimate {
  /** kg, rounded to 0.1. min = max when the gender is female or male. */
  rangeKg: NumberRange
  /** kg/m^2 used for min and max. */
  bmi: NumberRange
  /** The sex values used: one for female or male, both otherwise. */
  sexBasis: 'female' | 'male' | 'both'
  dataset: PopulationDataset
  /** The survey age group, e.g. { min: 30, max: 39 }. max null = "and older". */
  ageGroup: { min: number; max: number | null }
  heightCm: number
  source: string
}

const round1 = (n: number) => Math.round(n * 10) / 10
const HEIGHT = METRIC_BOUNDS.height_cm

export function estimatedWeightFromPopulation(input: {
  gender: AthleteGender | null | undefined
  heightCm: number | null | undefined
  ageYears: number | null | undefined
  dataset: PopulationDataset
}): PopulationWeightEstimate | null {
  const { heightCm, ageYears, dataset } = input
  if (typeof heightCm !== 'number' || !Number.isFinite(heightCm)) return null
  if (heightCm < HEIGHT.min || heightCm > HEIGHT.max) return null
  if (typeof ageYears !== 'number' || !Number.isInteger(ageYears)) return null
  const table = POPULATION_BMI[dataset]
  const row = table.rows.find((r) => ageYears >= r.minAge && (r.maxAge === null || ageYears <= r.maxAge))
  if (!row) return null

  const sexBasis = input.gender === 'female' || input.gender === 'male' ? input.gender : 'both'
  const bmi: NumberRange =
    sexBasis === 'both'
      ? { min: Math.min(row.male, row.female), max: Math.max(row.male, row.female) }
      : { min: row[sexBasis], max: row[sexBasis] }
  const m2 = (heightCm / 100) ** 2
  return {
    rangeKg: { min: round1(bmi.min * m2), max: round1(bmi.max * m2) },
    bmi,
    sexBasis,
    dataset,
    ageGroup: { min: row.minAge, max: row.maxAge },
    heightCm,
    source: table.source,
  }
}
