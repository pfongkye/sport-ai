import { ENERGY_AVAILABILITY_REFERENCE_POINTS } from './formulas'

/**
 * Where an energy availability estimate (a value or a range, kcal/kg fat-free mass/day) sits
 * against the two reference points, 45 and 30 (spec athlete-profile-body-map, Req 3.4).
 *
 * This is POSITION, not a verdict. The names carry the numbers on purpose: the stand says
 * impairments occur across a continuum, not at a single threshold, so the app never labels a
 * value "normal", "adequate", "low", "healthy" or "at risk". The UI repeats the continuum sentence
 * next to the position.
 *
 * Comparison uses values rounded to one decimal, the precision the card shows, so 29.96 (shown 30)
 * is `between_30_45`. A value at 45 is `above_45` (at or above), at 30 it is `between_30_45`.
 * A point value (low = high) never gives a `spans_*` position.
 */
export type EaPosition =
  | 'above_45'
  | 'between_30_45'
  | 'below_30'
  | 'spans_45'
  | 'spans_30'
  | 'spans_both'

export interface EaRange {
  low: number
  high: number
}

const round1 = (n: number) => Math.round(n * 10) / 10

export function eaPosition(range: EaRange): EaPosition {
  const { energyBalance: upper, impairedFunctionBelow: lower } = ENERGY_AVAILABILITY_REFERENCE_POINTS
  const low = round1(Math.min(range.low, range.high))
  const high = round1(Math.max(range.low, range.high))
  if (low >= upper) return 'above_45'
  if (high < lower) return 'below_30'
  if (low >= lower) return high >= upper ? 'spans_45' : 'between_30_45'
  return high >= upper ? 'spans_both' : high >= lower ? 'spans_30' : 'below_30'
}

/** The sentence about a clinician or dietitian shows when the LOW end of the range is below 30. */
export function showsClinicianLine(range: EaRange): boolean {
  return round1(Math.min(range.low, range.high)) < ENERGY_AVAILABILITY_REFERENCE_POINTS.impairedFunctionBelow
}
