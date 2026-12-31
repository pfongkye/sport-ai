/**
 * Plausibility bounds (Req 2.6) and the 10% deviation rule (Req 2.5). Pure, no I/O.
 * Used by the form (client) and by the API route (server). Results are typed values, not exceptions.
 */

export const METRICS = ['max_hr', 'resting_hr', 'weight_kg', 'height_cm', 'body_fat_pct'] as const
export type MetricName = (typeof METRICS)[number]

/**
 * Hard bounds, inclusive. Values outside are rejected (Req 2.6).
 * App design values to catch typing errors and impossible entries. They are not published
 * findings and have no source (docs/athlete-formulas.md, "Input validation").
 */
export const METRIC_BOUNDS: Record<MetricName, { min: number; max: number }> = {
  max_hr: { min: 120, max: 230 }, // bpm
  resting_hr: { min: 25, max: 120 }, // bpm
  weight_kg: { min: 25, max: 250 },
  height_cm: { min: 100, max: 250 },
  body_fat_pct: { min: 3, max: 60 },
}

/** A deviation at or above this fraction of the reference asks for confirmation. App design value, not a published finding. */
export const DEVIATION_THRESHOLD = 0.1

export type BoundsResult =
  | { status: 'ok' }
  | { status: 'out_of_bounds'; metric: MetricName; value: number; min: number; max: number }

export function checkBounds(metric: MetricName, value: number): BoundsResult {
  const { min, max } = METRIC_BOUNDS[metric]
  if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) {
    return { status: 'ok' }
  }
  return { status: 'out_of_bounds', metric, value, min, max }
}

function validReference(reference: number | null | undefined): reference is number {
  return typeof reference === 'number' && Number.isFinite(reference) && reference > 0
}

/**
 * |next − reference| / reference.
 * Returns null when there is nothing to compare against: the reference is missing, not finite,
 * zero or negative (all measured values here are positive), or `next` is not finite.
 * It never divides by zero.
 */
export function deviation(reference: number | null | undefined, next: number): number | null {
  if (!validReference(reference) || typeof next !== 'number' || !Number.isFinite(next)) return null
  return Math.abs(next - reference) / reference
}

/**
 * True when the deviation is 10% or more, in either direction.
 * False when there is no usable reference: with nothing to compare against there is nothing to confirm.
 * A tiny tolerance keeps an exact 10% change (for example 50 to 55) from slipping under the
 * threshold through floating-point error.
 */
export function isDeviating(reference: number | null | undefined, next: number): boolean {
  const d = deviation(reference, next)
  return d !== null && d >= DEVIATION_THRESHOLD - 1e-9
}

export type WriteDecision =
  | { decision: 'accept' }
  | { decision: 'needs_confirmation'; deviation: number }
  | { decision: 'reject'; reason: 'out_of_bounds'; bounds: { min: number; max: number } }

/**
 * Decision for a metric write.
 * 1. Out of bounds: reject. Confirmation does not override bounds.
 * 2. Deviation of 10% or more without `confirmedDeviation: true`: needs_confirmation.
 *    The server answers with an error so a client cannot skip the dialog.
 * 3. Otherwise accept.
 * `reference` is the previous stored value, or the formula value when none exists.
 */
export function decideMetricWrite(input: {
  metric: MetricName
  reference: number | null | undefined
  next: number
  confirmedDeviation?: boolean
}): WriteDecision {
  const bounds = checkBounds(input.metric, input.next)
  if (bounds.status === 'out_of_bounds') {
    return {
      decision: 'reject',
      reason: 'out_of_bounds',
      bounds: { min: bounds.min, max: bounds.max },
    }
  }
  if (isDeviating(input.reference, input.next) && input.confirmedDeviation !== true) {
    return {
      decision: 'needs_confirmation',
      deviation: deviation(input.reference, input.next) as number,
    }
  }
  return { decision: 'accept' }
}
