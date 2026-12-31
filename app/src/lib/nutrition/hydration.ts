import type { NumberRange } from '@/lib/athlete/formulas'
import { usableWeightKg } from './day-type'

/**
 * Typical hydration ranges (ACSM/AND/DC position stand 2016; Req 3.5).
 * Thomas DT, Erdman KA, Burke LM. J Acad Nutr Diet 2016;116(3):501-528,
 * doi:10.1016/j.jand.2015.12.006. Typical ranges, not prescriptions: sweat rates differ between
 * athletes (the stand reports 0.3-2.4 L/h), so the athlete finds their own by weighing.
 */
export const HYDRATION = {
  /** Drink to keep body weight loss under this share of body weight. */
  maxBodyWeightLossPct: 2,
  /** Typical intake during exercise, litres per hour. Never above the athlete's own sweat rate. */
  intakeLitresPerHour: { min: 0.4, max: 0.8 } as NumberRange,
  /** In the 2-4 h before exercise, ml per kg of body weight. */
  beforeMlPerKg: { min: 5, max: 10 } as NumberRange,
  beforeWindowHours: { min: 2, max: 4 } as NumberRange,
  /** After exercise, share of the fluid deficit to replace. */
  afterPctOfDeficit: { min: 125, max: 150 } as NumberRange,
  /** About 1 litre of fluid per kilogram of body weight lost. */
  litresPerKgLost: 1,
  source:
    'Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-28 (ACSM/AND/DC position stand). doi:10.1016/j.jand.2015.12.006',
} as const

export interface HydrationGuidance {
  /** Current weight the millilitres were computed from, or null when it is unknown. */
  weightKg: number | null
  maxBodyWeightLossPct: number
  intakeLitresPerHour: NumberRange
  beforeMlPerKg: NumberRange
  beforeWindowHours: NumberRange
  /** ml in the window before exercise, rounded to 10 ml. Null without a weight. */
  beforeMl: NumberRange | null
  afterPctOfDeficit: NumberRange
  litresPerKgLost: number
  source: string
}

const round10 = (n: number) => Math.round(n / 10) * 10

/** The static ranges plus the pre-exercise volume when the weight is known. Never uses a guessed weight. */
export function hydrationGuidance(weightKg: number | null | undefined): HydrationGuidance {
  const w = usableWeightKg(weightKg)
  return {
    weightKg: w,
    maxBodyWeightLossPct: HYDRATION.maxBodyWeightLossPct,
    intakeLitresPerHour: { ...HYDRATION.intakeLitresPerHour },
    beforeMlPerKg: { ...HYDRATION.beforeMlPerKg },
    beforeWindowHours: { ...HYDRATION.beforeWindowHours },
    beforeMl:
      w === null
        ? null
        : { min: round10(HYDRATION.beforeMlPerKg.min * w), max: round10(HYDRATION.beforeMlPerKg.max * w) },
    afterPctOfDeficit: { ...HYDRATION.afterPctOfDeficit },
    litresPerKgLost: HYDRATION.litresPerKgLost,
    source: HYDRATION.source,
  }
}
