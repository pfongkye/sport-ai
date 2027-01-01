/**
 * Published formulas for athlete parameters. Pure, no I/O, no clock.
 *
 * Rules for this file (spec: .kiro/specs/athlete-profile-body-map):
 * - A missing or unusable input gives `null`. No function invents a default (spec principle).
 * - Every result says `kind: 'estimate'` plus its formula name, inputs and source, so the UI can
 *   never show a computed value as the athlete's own (Req 9.1, 1.4).
 * - Source comments give author, year, journal and DOI only. No text or tables from the papers
 *   are copied here (Req 10.1, 10.2).
 * - A DOI appears only where it was checked. Where none is given, the DOI was not checked
 *   (licence pass, Req 10): see references.md.
 */

import type { AthleteGender, CalcConstant } from '@/types/database'

// Defined once with the database types (035_athlete_metrics.sql), re-exported for callers.
export type { AthleteGender, CalcConstant }

/**
 * Stable id of each formula name. The UI translates the name through the key
 * `athleteValues.formula.<id>`; `formula` below stays the English text (docs, tests, AI text).
 */
export const FORMULA_IDS = [
  'tanaka_max_hr',
  'percent_max_hr',
  'karvonen_hrr',
  'cunningham_ffm',
  'mifflin_st_jeor',
  'running_net_cost',
  'energy_availability',
  'daily_macro_ranges',
  'riegel',
  'daniels_gilbert',
] as const
export type FormulaId = (typeof FORMULA_IDS)[number]

/** Fields shared by every formula result. */
export interface EstimateMeta<I> {
  kind: 'estimate'
  /** Stable id of the formula, for translating its name. */
  formulaId: FormulaId
  /** Formula name in English. Translate through `formulaId` for display. */
  formula: string
  /** The inputs actually used, so the UI can display them. */
  inputs: I
  /** Short citation. */
  source: string
}

export interface NumberRange {
  min: number
  max: number
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

// ---------------------------------------------------------------------------------------------
// Age
// ---------------------------------------------------------------------------------------------

/**
 * Completed years between a date of birth and `asOf`, both `YYYY-MM-DD`.
 * `asOf` is a parameter on purpose: the caller owns the clock. Returns null for an invalid date
 * or when `asOf` is before the date of birth.
 */
export function ageYears(dateOfBirth: string | null | undefined, asOf: string): number | null {
  const dob = parseIsoDate(dateOfBirth)
  const now = parseIsoDate(asOf)
  if (!dob || !now) return null
  let age = now.y - dob.y
  if (now.m < dob.m || (now.m === dob.m && now.d < dob.d)) age -= 1
  return age >= 0 ? age : null
}

function parseIsoDate(s: string | null | undefined): { y: number; m: number; d: number } | null {
  if (typeof s !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const check = new Date(Date.UTC(y, m - 1, d))
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return null
  }
  return { y, m, d }
}

// ---------------------------------------------------------------------------------------------
// Maximum heart rate
// ---------------------------------------------------------------------------------------------

export interface MaxHrEstimate extends EstimateMeta<{ ageYears: number }> {
  bpm: number
}

/**
 * Max HR = 208 − 0.7 × age. Independent of sex (Req 1.2), so no gender input.
 * Source: Tanaka H, Monahan KD, Seals DR. J Am Coll Cardiol 2001;37(1):153-156.
 * DOI 10.1016/S0735-1097(00)01054-8.
 * Individual error is large (Robergs & Landwehr, J Exerc Physiol online 2002;5(2): 7-11 bpm),
 * so the athlete's own measured value always wins (Req 2.1).
 */
export function maxHrTanaka(
  dateOfBirth: string | null | undefined,
  asOf: string
): MaxHrEstimate | null {
  const age = ageYears(dateOfBirth, asOf)
  if (age === null) return null
  return {
    kind: 'estimate',
    bpm: round(208 - 0.7 * age, 1),
    formulaId: 'tanaka_max_hr',
    formula: 'Tanaka 2001: 208 − 0.7 × age',
    inputs: { ageYears: age },
    source:
      'Tanaka, Monahan, Seals. J Am Coll Cardiol 2001;37(1):153-6. doi:10.1016/S0735-1097(00)01054-8',
  }
}

// ---------------------------------------------------------------------------------------------
// Heart rate zones
// ---------------------------------------------------------------------------------------------

/**
 * Zone boundaries as a fraction of the base (heart rate reserve, or max HR).
 *
 * CONVENTION, NOT A CITED FINDING: the five-zone split below is a common coaching convention.
 * The percentages are not verified against a source (see references.md). Keep the split in this
 * one constant so it can be replaced when a source is checked. Each pair is [lower, upper).
 * The last zone includes its upper bound.
 */
export const HR_ZONE_BOUNDS: readonly (readonly [number, number])[] = [
  [0.5, 0.6],
  [0.6, 0.7],
  [0.7, 0.8],
  [0.8, 0.9],
  [0.9, 1.0],
]

export interface HrZone {
  zone: number
  /** Lower bound in bpm, rounded to the nearest beat. */
  minBpm: number
  /** Upper bound in bpm, rounded to the nearest beat. */
  maxBpm: number
}

export interface HrZonesEstimate extends EstimateMeta<{ maxHr: number; restingHr: number | null }> {
  method: 'karvonen' | 'percent_max_hr'
  zones: HrZone[]
}

/**
 * Karvonen (heart rate reserve) when resting HR is known and below max HR, else % of max HR.
 * Karvonen: target = rest + fraction × (max − rest).
 * Source: Karvonen MJ, Kentala E, Mustala O. Ann Med Exp Biol Fenn 1957;35(3):307-315.
 * The zone percentages are a convention, see HR_ZONE_BOUNDS.
 */
export function hrZones(
  maxHr: number | null | undefined,
  restingHr?: number | null
): HrZonesEstimate | null {
  if (!isNum(maxHr) || maxHr <= 0) return null
  const rest = isNum(restingHr) && restingHr > 0 && restingHr < maxHr ? restingHr : null
  const at = (f: number) => Math.round(rest === null ? f * maxHr : rest + f * (maxHr - rest))
  return {
    kind: 'estimate',
    method: rest === null ? 'percent_max_hr' : 'karvonen',
    formulaId: rest === null ? 'percent_max_hr' : 'karvonen_hrr',
    formula: rest === null ? '% of max HR' : 'Karvonen (heart rate reserve)',
    inputs: { maxHr, restingHr: rest },
    source:
      'Karvonen, Kentala, Mustala. Ann Med Exp Biol Fenn 1957;35(3):307-15. Zone split: convention',
    zones: HR_ZONE_BOUNDS.map(([lo, hi], i) => ({ zone: i + 1, minBpm: at(lo), maxBpm: at(hi) })),
  }
}

// ---------------------------------------------------------------------------------------------
// Resting energy
// ---------------------------------------------------------------------------------------------

export interface RestingEnergyInputs {
  weightKg: number
  heightCm?: number | null
  ageYears?: number | null
  gender?: AthleteGender | null
  /** Athlete's explicit choice of constant for `other` / `unspecified` (Req 1.3). */
  calcConstant?: CalcConstant | null
  /** Body fat %, when known. Switches to an FFM-based equation. */
  bodyFatPct?: number | null
}

export interface RestingEnergyEstimate extends EstimateMeta<{
  weightKg: number
  heightCm: number | null
  ageYears: number | null
  bodyFatPct: number | null
  /** Constant used: female, male, or both (range) for Mifflin-St Jeor. Null for FFM-based. */
  constant: CalcConstant | 'both' | null
}> {
  /** kcal/day. Both ends are equal unless two constants were used. */
  range: NumberRange
}

/**
 * Resting energy in kcal/day.
 *
 * With body fat known: Cunningham 1991, 370 + 21.6 × FFM kg. Gender is not needed (Req 1.3).
 * Calculators call this equation "Katch-McArdle"; the published source is Cunningham 1991.
 * (Cunningham 1980, 500 + 22 × FFM kg, is an earlier FFM-based equation; it is not implemented.)
 * Otherwise Mifflin-St Jeor: 10 × kg + 6.25 × cm − 5 × age + 5 (male) or − 161 (female).
 * For `other` / `unspecified` without `calcConstant`, the range spans both constants.
 *
 * Sources:
 * - Mifflin MD, St Jeor ST, et al. Am J Clin Nutr 1990;51(2):241-247. doi:10.1093/ajcn/51.2.241
 * - Cunningham JJ. Body composition as a determinant of energy expenditure: a synthetic review and
 *   a proposed general prediction equation. Am J Clin Nutr 1991;54(6):963-969. The abstract gives
 *   370 + 21.6 × FFM and says it explains 65-90% of the variation in resting energy expenditure.
 *   Athletes: the Cunningham equations did not differ from measured values in a meta-analysis
 *   (O'Neill, Corish, Horner. Sports Med 2023;53(12):2373-2398. doi:10.1007/s40279-023-01896-z).
 * - Cunningham JJ. Am J Clin Nutr 1980;33(11):2372-2374 (comment only).
 * The result is an estimate: the ACSM/AND/DC 2016 stand says RMR may be about 10% above BMR.
 */
export function restingEnergy(input: RestingEnergyInputs): RestingEnergyEstimate | null {
  const { weightKg } = input
  if (!isNum(weightKg) || weightKg <= 0) return null

  const bf = isNum(input.bodyFatPct) ? input.bodyFatPct : null
  if (bf !== null) {
    if (bf < 0 || bf >= 100) return null
    const ffm = weightKg * (1 - bf / 100)
    const kcal = round(370 + 21.6 * ffm, 1)
    return {
      kind: 'estimate',
      range: { min: kcal, max: kcal },
      formulaId: 'cunningham_ffm',
      formula: 'Cunningham 1991: 370 + 21.6 × fat-free mass (kg)',
      inputs: {
        weightKg,
        heightCm: null,
        ageYears: null,
        bodyFatPct: bf,
        constant: null,
      },
      source: 'Cunningham JJ. Am J Clin Nutr 1991;54(6):963-969',
    }
  }

  const { heightCm, ageYears: age } = input
  if (!isNum(heightCm) || heightCm <= 0 || !isNum(age) || age < 0) return null

  const base = 10 * weightKg + 6.25 * heightCm - 5 * age
  const gender = input.gender ?? 'unspecified'
  let constant: CalcConstant | 'both'
  if (gender === 'female' || gender === 'male') constant = gender
  else
    constant =
      input.calcConstant === 'female' || input.calcConstant === 'male' ? input.calcConstant : 'both'

  const female = round(base - 161, 1)
  const male = round(base + 5, 1)
  const range: NumberRange =
    constant === 'female'
      ? { min: female, max: female }
      : constant === 'male'
        ? { min: male, max: male }
        : { min: female, max: male }

  return {
    kind: 'estimate',
    range,
    formulaId: 'mifflin_st_jeor',
    formula: 'Mifflin-St Jeor: 10 × kg + 6.25 × cm − 5 × age + (5 male | −161 female)',
    inputs: { weightKg, heightCm, ageYears: age, bodyFatPct: null, constant },
    source: 'Mifflin, St Jeor, et al. Am J Clin Nutr 1990;51(2):241-7. doi:10.1093/ajcn/51.2.241',
  }
}

// ---------------------------------------------------------------------------------------------
// Running energy
// ---------------------------------------------------------------------------------------------

export interface RunningEnergyEstimate extends EstimateMeta<{
  weightKg: number
  distanceKm: number
}> {
  /** Net kcal (above resting). Resting energy must not be added a second time. */
  netKcal: number
}

/**
 * Net energy cost of flat running: about 1 kcal × kg × km, independent of speed.
 * Source: Margaria R, Cerretelli P, Aghemo P, Sassi G. J Appl Physiol 1963;18(2):367-370.
 * "1 kcal/kg/km" is the usual rounding of that finding. Athletes measured 5-7% lower.
 * Hills, wind and terrain are not modelled.
 */
export function runningEnergyNet(
  weightKg: number | null | undefined,
  distanceKm: number | null | undefined
): RunningEnergyEstimate | null {
  if (!isNum(weightKg) || weightKg <= 0 || !isNum(distanceKm) || distanceKm < 0) return null
  return {
    kind: 'estimate',
    netKcal: round(weightKg * distanceKm, 1),
    formulaId: 'running_net_cost',
    formula: 'Net cost of running on flat ground: about 1 kcal × kg × km',
    inputs: { weightKg, distanceKm },
    source: 'Margaria, Cerretelli, Aghemo, Sassi. J Appl Physiol 1963;18(2):367-70',
  }
}

// ---------------------------------------------------------------------------------------------
// Energy availability
// ---------------------------------------------------------------------------------------------

/**
 * Reference points in kcal/kg FFM/day. Data only: no pass/fail verdict (Req 3.4).
 * Source: Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-528, citing Loucks (see
 * `energyAvailability`).
 */
export const ENERGY_AVAILABILITY_REFERENCE_POINTS = {
  /** Energy balance in the cited work. */
  energyBalance: 45,
  /** Below this, impaired function was linked to low availability. There is no single threshold. */
  impairedFunctionBelow: 30,
} as const

export interface EnergyAvailabilityEstimate extends EstimateMeta<{
  intakeKcal: number
  exerciseKcal: number
  weightKg: number
  bodyFatPct: number
  ffmKg: number
}> {
  /** kcal per kg fat-free mass per day. */
  kcalPerKgFfm: number
  referencePoints: typeof ENERGY_AVAILABILITY_REFERENCE_POINTS
}

/**
 * Energy availability = (energy intake − exercise energy) / fat-free mass.
 * FFM = weight × (1 − body fat / 100).
 * Sources: Thomas DT, Erdman KA, Burke LM. J Acad Nutr Diet 2016;116(3):501-528
 * (doi:10.1016/j.jand.2015.12.006); Loucks AB, Kiens B, Wright HH. J Sports Sci 2011;29(S1):S7-S15;
 * Loucks AB, Thuma JR. J Clin Endocrinol Metab 2003;88(1):297-311.
 * The result carries the reference points as data. It never says "adequate" or "low".
 */
export function energyAvailability(input: {
  intakeKcal: number | null | undefined
  exerciseKcal: number | null | undefined
  weightKg: number | null | undefined
  bodyFatPct: number | null | undefined
}): EnergyAvailabilityEstimate | null {
  const { intakeKcal, exerciseKcal, weightKg, bodyFatPct } = input
  if (!isNum(intakeKcal) || !isNum(exerciseKcal) || !isNum(weightKg) || !isNum(bodyFatPct))
    return null
  if (intakeKcal < 0 || exerciseKcal < 0 || weightKg <= 0 || bodyFatPct < 0 || bodyFatPct >= 100)
    return null
  const ffmKg = weightKg * (1 - bodyFatPct / 100)
  return {
    kind: 'estimate',
    kcalPerKgFfm: (intakeKcal - exerciseKcal) / ffmKg,
    referencePoints: ENERGY_AVAILABILITY_REFERENCE_POINTS,
    formulaId: 'energy_availability',
    formula: 'Energy availability: (intake − exercise energy) / fat-free mass',
    inputs: { intakeKcal, exerciseKcal, weightKg, bodyFatPct, ffmKg },
    source:
      'Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-28. doi:10.1016/j.jand.2015.12.006',
  }
}

// ---------------------------------------------------------------------------------------------
// Daily macronutrient ranges
// ---------------------------------------------------------------------------------------------

export const TRAINING_LOADS = ['light', 'moderate', 'high', 'very_high'] as const
export type TrainingLoad = (typeof TRAINING_LOADS)[number]

/** Carbohydrate g/kg/day by training load. Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-528, Table 2. */
const CARB_G_PER_KG: Record<TrainingLoad, NumberRange> = {
  light: { min: 3, max: 5 },
  moderate: { min: 5, max: 7 }, // about 1 h/day
  high: { min: 6, max: 10 }, // 1-3 h/day
  very_high: { min: 8, max: 12 }, // more than 4-5 h/day
}
// Protein and fat ranges: Thomas, Erdman, Burke 2016 (same source as the carbohydrate ranges).
const PROTEIN_G_PER_KG: NumberRange = { min: 1.2, max: 2.0 }
const FAT_PCT_OF_ENERGY: NumberRange = { min: 20, max: 35 }

export interface DailyMacroRanges extends EstimateMeta<{ weightKg: number; load: TrainingLoad }> {
  carbsG: NumberRange
  proteinG: NumberRange
  /** Fat as % of total energy. Grams need a total energy figure, which this function does not take. */
  fatPctOfEnergy: NumberRange
  perKg: { carbs: NumberRange; protein: NumberRange }
}

/**
 * Daily ranges for a given body weight and training load.
 * Source: Thomas DT, Erdman KA, Burke LM. J Acad Nutr Diet 2016;116(3):501-528
 * (doi:10.1016/j.jand.2015.12.006) and Med Sci Sports Exerc 2016;48(3):543-568.
 * Ranges, not targets: the stand says they are not absolute or universal recommendations.
 */
export function dailyMacroRanges(
  weightKg: number | null | undefined,
  load: TrainingLoad | null | undefined
): DailyMacroRanges | null {
  if (!isNum(weightKg) || weightKg <= 0 || !load || !(load in CARB_G_PER_KG)) return null
  const c = CARB_G_PER_KG[load]
  return {
    kind: 'estimate',
    carbsG: { min: round(c.min * weightKg, 1), max: round(c.max * weightKg, 1) },
    proteinG: {
      min: round(PROTEIN_G_PER_KG.min * weightKg, 1),
      max: round(PROTEIN_G_PER_KG.max * weightKg, 1),
    },
    fatPctOfEnergy: { ...FAT_PCT_OF_ENERGY },
    perKg: { carbs: { ...c }, protein: { ...PROTEIN_G_PER_KG } },
    formulaId: 'daily_macro_ranges',
    formula: 'Daily carbohydrate, protein and fat ranges by training load',
    inputs: { weightKg, load },
    source:
      'Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-28. doi:10.1016/j.jand.2015.12.006',
  }
}

// ---------------------------------------------------------------------------------------------
// Race equivalence
// ---------------------------------------------------------------------------------------------

export interface RiegelEstimate extends EstimateMeta<{
  knownDistanceM: number
  knownTimeS: number
  targetDistanceM: number
}> {
  timeS: number
}

/**
 * Riegel: T2 = T1 × (D2 / D1)^1.06.
 * Source: Riegel PS. Athletic records and human endurance. Am Sci 1981;69(3):285-290.
 * Stated range: about 3.5 to 230 minutes. Outside it the result is less reliable.
 */
export function riegelTime(
  knownDistanceM: number,
  knownTimeS: number,
  targetDistanceM: number
): RiegelEstimate | null {
  if (![knownDistanceM, knownTimeS, targetDistanceM].every((n) => isNum(n) && n > 0)) return null
  return {
    kind: 'estimate',
    timeS: knownTimeS * (targetDistanceM / knownDistanceM) ** 1.06,
    formulaId: 'riegel',
    formula: 'Riegel: T2 = T1 × (D2 / D1)^1.06',
    inputs: { knownDistanceM, knownTimeS, targetDistanceM },
    source: 'Riegel. Am Sci 1981;69(3):285-90',
  }
}

/** Oxygen cost of running at v m/min (Daniels-Gilbert 1979), ml/kg/min. */
function oxygenCost(vMetersPerMin: number): number {
  return -4.6 + 0.182258 * vMetersPerMin + 0.000104 * vMetersPerMin ** 2
}

/** Fraction of maximal oxygen uptake sustainable for t minutes (Daniels-Gilbert 1979). */
function sustainableFraction(tMinutes: number): number {
  return (
    0.8 + 0.1894393 * Math.exp(-0.012778 * tMinutes) + 0.2989558 * Math.exp(-0.1932605 * tMinutes)
  )
}

const DG_FORMULA =
  'Daniels-Gilbert: oxygen cost of running divided by the sustainable fraction of VO2max'
const DG_SOURCE = 'Daniels, Gilbert. Oxygen Power: Performance Tables for Distance Runners. 1979'

export interface Vo2maxFromRace extends EstimateMeta<{ distanceM: number; timeS: number }> {
  /** ml/kg/min. An estimate from one race result, not a lab measurement. */
  value: number
}

/**
 * Estimated VO2max in ml/kg/min from one race result, using the Daniels-Gilbert 1979 equations
 * (the basis of the "VDOT" tables). Named for what it is: an estimate from a race, not a test.
 * v in m/min, t in minutes. Valid for races of roughly 1500 m to the marathon.
 */
export function estimatedVo2maxFromRace(distanceM: number, timeS: number): Vo2maxFromRace | null {
  if (!isNum(distanceM) || !isNum(timeS) || distanceM <= 0 || timeS <= 0) return null
  const tMin = timeS / 60
  return {
    kind: 'estimate',
    value: oxygenCost(distanceM / tMin) / sustainableFraction(tMin),
    formulaId: 'daniels_gilbert',
    formula: DG_FORMULA,
    inputs: { distanceM, timeS },
    source: DG_SOURCE,
  }
}

export interface RaceTimeForVo2max extends EstimateMeta<{
  estimatedVo2max: number
  distanceM: number
}> {
  timeS: number
}

/**
 * Inverse of estimatedVo2maxFromRace: the race time for a distance at a given estimated VO2max,
 * found by bisection. Returns null when the value cannot be reached between 30 s and 100 h.
 */
export function raceTimeForEstimatedVo2max(
  estimatedVo2max: number,
  distanceM: number
): RaceTimeForVo2max | null {
  if (!isNum(estimatedVo2max) || !isNum(distanceM) || estimatedVo2max <= 0 || distanceM <= 0)
    return null
  const f = (timeS: number) => (estimatedVo2maxFromRace(distanceM, timeS) as Vo2maxFromRace).value
  // The estimated value falls as time grows, so lo gives a high value and hi a low one.
  let lo = 30
  let hi = 360000
  if (f(lo) < estimatedVo2max || f(hi) > estimatedVo2max) return null
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    if (f(mid) > estimatedVo2max) lo = mid
    else hi = mid
  }
  return {
    kind: 'estimate',
    timeS: (lo + hi) / 2,
    formulaId: 'daniels_gilbert',
    formula: DG_FORMULA,
    inputs: { estimatedVo2max, distanceM },
    source: DG_SOURCE,
  }
}

function round(n: number, digits: number): number {
  const p = 10 ** digits
  return Math.round(n * p) / p
}
