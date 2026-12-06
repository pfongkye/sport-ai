import type { NutritionDayType, RecipeMacros, RecipeMealSlot } from './types'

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

export const DEFAULT_WEIGHT_KG = 70
const MIN_WEIGHT_KG = 35
const MAX_WEIGHT_KG = 200

/** Daily grams per kg of body weight. Fat is the same for every day type. */
const G_PER_KG: Record<NutritionDayType, { carbs: number; protein: number; fat: number }> = {
  rest: { carbs: 3, protein: 1.6, fat: 1 },
  easy: { carbs: 5, protein: 1.6, fat: 1 },
  quality: { carbs: 6, protein: 1.7, fat: 1 },
  long: { carbs: 8, protein: 1.7, fat: 1 },
  strength: { carbs: 4, protein: 2, fat: 1 },
}

export function dailyTargets(dayType: NutritionDayType, weightKg?: number | null): RecipeMacros {
  const w =
    typeof weightKg === 'number' &&
    Number.isFinite(weightKg) &&
    weightKg >= MIN_WEIGHT_KG &&
    weightKg <= MAX_WEIGHT_KG
      ? weightKg
      : DEFAULT_WEIGHT_KG
  const g = G_PER_KG[dayType]
  const carbs = Math.round(g.carbs * w)
  const protein = Math.round(g.protein * w)
  const fat = Math.round(g.fat * w)
  return { kcal: carbs * 4 + protein * 4 + fat * 9, protein_g: protein, carbs_g: carbs, fat_g: fat }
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
  macros: RecipeMacros
}

/** Fueling plan for a day: one target per used timing slot, in pre/during/post/main order. */
export function slotTargets(dayType: NutritionDayType, weightKg?: number | null): SlotTarget[] {
  const daily = dailyTargets(dayType, weightKg)
  const order: RecipeMealSlot[] = ['pre', 'during', 'post', 'main']
  return order.flatMap((slot) => {
    const share = SLOT_SHARE[dayType][slot]
    if (!share) return []
    return [
      {
        slot,
        share,
        macros: {
          kcal: Math.round(daily.kcal * share),
          protein_g: Math.round(daily.protein_g * share),
          carbs_g: Math.round(daily.carbs_g * share),
          fat_g: Math.round(daily.fat_g * share),
        },
      },
    ]
  })
}
