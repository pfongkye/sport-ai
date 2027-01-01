import { dailyMacroRanges, type FormulaId, type NumberRange, type TrainingLoad } from '@/lib/athlete/formulas'
import { METRIC_BOUNDS } from '@/lib/athlete/validate'
import type { PopulationWeightEstimate } from '@/lib/athlete/population-weight'
import type { NutritionDayType, RecipeMealSlot } from './types'

export interface DaySession {
  sport_type: string
  session_type?: string | null
  target_duration_s?: number | null
  target_hr_zone?: number | null
  status?: string | null
}

const QUALITY_RE =
  /tempo|interval|threshold|vo2|fartlek|race|hill|speed|repeat|match|sprint|quality/i
const LONG_RE = /long/i
const REST_RE = /^\s*(rest|off|recovery day)\s*$/i

/** Minutes after which a single session counts as "long", per sport. */
const LONG_MINUTES: Record<string, number> = { run: 75, cycle: 120, football: 120 }
const DEFAULT_LONG_MINUTES = 90
/** Total planned minutes in a day that makes it "long" even without one long session. */
const LONG_TOTAL_MINUTES = 150

function isActive(s: DaySession): boolean {
  if (s.status === 'skipped') return false
  if (s.session_type && REST_RE.test(s.session_type)) return false
  return true
}

/**
 * Deterministic day type from the sessions planned (or done) on one date.
 * Priority: long > quality > strength > easy > rest. No sessions means rest.
 */
export function classifyDayType(
  sessions: readonly DaySession[] | null | undefined
): NutritionDayType {
  const active = (sessions ?? []).filter(isActive)
  if (active.length === 0) return 'rest'

  const minutes = (s: DaySession) => (s.target_duration_s ?? 0) / 60
  const total = active.reduce((sum, s) => sum + minutes(s), 0)

  const isLong = (s: DaySession) =>
    s.sport_type !== 'gym' &&
    (LONG_RE.test(s.session_type ?? '') ||
      minutes(s) >= (LONG_MINUTES[s.sport_type] ?? DEFAULT_LONG_MINUTES))
  if (active.some(isLong) || total >= LONG_TOTAL_MINUTES) return 'long'

  const isQuality = (s: DaySession) =>
    s.sport_type !== 'gym' &&
    (QUALITY_RE.test(s.session_type ?? '') ||
      (s.target_hr_zone ?? 0) >= 4 ||
      s.sport_type === 'football')
  if (active.some(isQuality)) return 'quality'

  if (active.some((s) => s.sport_type === 'gym')) return 'strength'
  return 'easy'
}

/**
 * ACSM/AND/DC 2016 training load (Table 2 row) for each day type. The classifier above sets the
 * durations, so the mapping follows them:
 * - rest: no session, "light" (3-5 g/kg).
 * - easy: no session reaches the long threshold (run under 75 min, cycle under 120 min) and the day
 *   totals under 150 min, so the usual easy day is about 1 h of training: "moderate" (5-7 g/kg).
 * - strength: a gym session is about 1 h: "moderate" (5-7 g/kg).
 * - quality: tempo, intervals, zone 4+ or football, 1-2.5 h in total: "high" (6-10 g/kg, 1-3 h/day).
 * - long: a long session (75 min run, 120 min ride) or 150 min or more in the day: "high"
 *   (1-3 h/day). The classifier does not tell a 3 h day from a 5 h day, so "very_high"
 *   (more than 4-5 h/day) is never chosen from the day type.
 * The table gives a range per row, so a day near either end of its row still falls inside it.
 */
export const DAY_TYPE_LOAD: Record<NutritionDayType, TrainingLoad> = {
  rest: 'light',
  easy: 'moderate',
  quality: 'high',
  long: 'high',
  strength: 'moderate',
}

const WEIGHT_BOUNDS = METRIC_BOUNDS.weight_kg

/** The weight when it is a usable number inside the stored-weight bounds, otherwise null. No default is invented. */
export function usableWeightKg(weightKg: number | null | undefined): number | null {
  return typeof weightKg === 'number' &&
    Number.isFinite(weightKg) &&
    weightKg >= WEIGHT_BOUNDS.min &&
    weightKg <= WEIGHT_BOUNDS.max
    ? weightKg
    : null
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d
const scale = (r: NumberRange, k: number, d = 1): NumberRange => ({
  min: round(r.min * k, d),
  max: round(r.max * k, d),
})

/** A macronutrient range: g/kg always, grams when the weight is known or estimated (see `weightBasis`). */
export interface MacroRange {
  perKg: NumberRange
  grams: NumberRange | null
}

export interface DailyTargets {
  dayType: NutritionDayType
  load: TrainingLoad
  /** Current (entered) weight, or null when it is unknown or unusable. Never the estimate. */
  weightKg: number | null
  /**
   * What the grams come from: the entered weight, a population estimate (no weight entered, see
   * `population-weight.ts`), or nothing (grams null).
   */
  weightBasis: 'measured' | 'estimate' | null
  /** Set when `weightBasis` is 'estimate'. */
  weightEstimate: PopulationWeightEstimate | null
  carbs: MacroRange
  protein: MacroRange
  /** Fat is a share of energy. Grams need a total energy figure, which the app does not have. */
  fatPctOfEnergy: NumberRange
  formulaId: FormulaId
  source: string
}

/**
 * Suggested daily ranges for a day type (Req 3.3, 3.6): carbohydrate by training load, protein
 * 1.2-2.0 g/kg, fat 20-35% of energy. Grams use the entered weight. Without one, grams use the
 * population estimate when one is passed (low end x lowest estimate, high end x highest estimate),
 * otherwise they are null and only the g/kg ranges are given. No weight is ever invented.
 */
export function dailyTargets(
  dayType: NutritionDayType,
  weightKg?: number | null,
  estimate?: PopulationWeightEstimate | null
): DailyTargets {
  const load = DAY_TYPE_LOAD[dayType]
  const w = usableWeightKg(weightKg)
  // Weight 1 gives the per-kg table itself, so the ranges live only in lib/athlete/formulas.ts.
  const perKg = dailyMacroRanges(1, load)!
  const est =
    w === null && estimate && usableWeightKg(estimate.rangeKg.min) !== null && usableWeightKg(estimate.rangeKg.max) !== null
      ? estimate
      : null
  let carbsG: NumberRange | null = null
  let proteinG: NumberRange | null = null
  if (w !== null) {
    const r = dailyMacroRanges(w, load)!
    carbsG = r.carbsG
    proteinG = r.proteinG
  } else if (est) {
    const lo = dailyMacroRanges(est.rangeKg.min, load)!
    const hi = dailyMacroRanges(est.rangeKg.max, load)!
    carbsG = { min: lo.carbsG.min, max: hi.carbsG.max }
    proteinG = { min: lo.proteinG.min, max: hi.proteinG.max }
  }
  return {
    dayType,
    load,
    weightKg: w,
    weightBasis: w !== null ? 'measured' : est ? 'estimate' : null,
    weightEstimate: est,
    carbs: { perKg: perKg.perKg.carbs, grams: carbsG },
    protein: { perKg: perKg.perKg.protein, grams: proteinG },
    fatPctOfEnergy: perKg.fatPctOfEnergy,
    formulaId: perKg.formulaId,
    source: perKg.source,
  }
}

/** Share of the daily macros eaten in each timing slot. Missing slot = not used that day. */
const SLOT_SHARE: Record<NutritionDayType, Partial<Record<RecipeMealSlot, number>>> = {
  rest: { main: 1 },
  easy: { pre: 0.1, post: 0.15, main: 0.75 },
  quality: { pre: 0.15, post: 0.2, main: 0.65 },
  long: { pre: 0.15, during: 0.15, post: 0.2, main: 0.5 },
  strength: { pre: 0.12, post: 0.2, main: 0.68 },
}

export interface SlotTarget {
  slot: RecipeMealSlot
  share: number
  carbs: MacroRange
  protein: MacroRange
}

const scaleMacro = (m: MacroRange, share: number): MacroRange => ({
  perKg: scale(m.perKg, share, 2),
  grams: m.grams ? scale(m.grams, share, 1) : null,
})

/** Fueling plan for a day: one range per used timing slot, in pre/during/post/main order. */
export function slotTargets(
  dayType: NutritionDayType,
  weightKg?: number | null,
  estimate?: PopulationWeightEstimate | null
): SlotTarget[] {
  const daily = dailyTargets(dayType, weightKg, estimate)
  const order: RecipeMealSlot[] = ['pre', 'during', 'post', 'main']
  return order.flatMap((slot) => {
    const share = SLOT_SHARE[dayType][slot]
    if (!share) return []
    return [
      { slot, share, carbs: scaleMacro(daily.carbs, share), protein: scaleMacro(daily.protein, share) },
    ]
  })
}

/**
 * Centre of a slot's gram ranges. Used only to rank recipes by closeness, never shown as a target.
 * Null when the weight is unknown: ranking then ignores macro closeness.
 */
export function rankingTarget(slot: SlotTarget): { carbs_g: number; protein_g: number } | null {
  if (!slot.carbs.grams || !slot.protein.grams) return null
  return {
    carbs_g: (slot.carbs.grams.min + slot.carbs.grams.max) / 2,
    protein_g: (slot.protein.grams.min + slot.protein.grams.max) / 2,
  }
}
