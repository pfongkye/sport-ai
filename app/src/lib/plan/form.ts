import type { ReadinessResult } from '@/types/activity'
import type { DailyCheckin } from '@/lib/checkins/store'
import { diffDays } from '@/lib/plan/dates'

export type FormLabel = ReadinessResult['label']

export interface FormScore {
  score: number
  label: FormLabel
  reasons: string[]
}

/** Score used when there is no training history at all (matches the sparse-data readiness default). */
const NO_HISTORY_SCORE = 80
/** A check-in older than this many days no longer describes how the athlete feels. */
const CHECKIN_MAX_AGE_DAYS = 1

export function labelForScore(score: number): FormLabel {
  return score >= 75 ? 'Fresh' : score >= 55 ? 'Optimal' : score >= 35 ? 'Tired' : 'Very Fatigued'
}

/**
 * Combined form: the objective TSB-based readiness score, lowered by the latest subjective
 * check-in. Subjective input can only lower the score, never raise it, so a cheerful check-in
 * cannot mask real fatigue. `today` is the athlete's local date (YYYY-MM-DD).
 */
export function computeFormScore(
  readiness: ReadinessResult | null,
  checkins: Pick<DailyCheckin, 'date' | 'mood' | 'energy' | 'soreness' | 'sleep_h'>[],
  today: string
): FormScore {
  const reasons: string[] = []
  let score: number
  if (readiness) {
    score = readiness.score
    reasons.push(
      `Training load: ${readiness.label.toLowerCase()} (readiness ${readiness.score}/100). ${readiness.message}`
    )
  } else {
    score = NO_HISTORY_SCORE
    reasons.push('No recent training history, so form rests on the check-in only.')
  }

  const latest = [...checkins]
    .filter((c) => {
      const age = diffDays(c.date, today)
      return age >= 0 && age <= CHECKIN_MAX_AGE_DAYS
    })
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0]

  if (!latest) return { score, label: labelForScore(score), reasons }

  let penalty = 0
  if (latest.mood <= 2) {
    const p = latest.mood === 1 ? 15 : 10
    penalty += p
    reasons.push(`Low mood (${latest.mood}/5): -${p}.`)
  }
  if (latest.energy <= 2) {
    const p = latest.energy === 1 ? 20 : 15
    penalty += p
    reasons.push(`Low energy (${latest.energy}/5): -${p}.`)
  }
  if (latest.soreness >= 4) {
    const p = latest.soreness === 5 ? 25 : 15
    penalty += p
    reasons.push(`High soreness (${latest.soreness}/5): -${p}.`)
  }
  if (latest.sleep_h !== null && latest.sleep_h < 6) {
    penalty += 5
    reasons.push(`Short sleep (${latest.sleep_h} h): -5.`)
  }
  if (penalty === 0) reasons.push('Check-in shows no subjective warning signs.')

  score = Math.max(0, score - penalty)
  return { score, label: labelForScore(score), reasons }
}
