/**
 * Deterministic post-processing of the model's plan using the training recap
 * (spec Req 6.6). Runs AFTER guardrails/repair so durations follow the final
 * distances. Only fills what the data supports; otherwise the model's value stays.
 *
 * No bpm range is written into the session text: it would keep the athlete's stored max HR in the
 * plan after the athlete deletes it or withdraws a consent. The zone is in `targetHrZone`, and the
 * plan page computes the range from the current max HR when it renders (`attachHrTargets`).
 */
import type { TrainingRecap } from './training-recap'
import { stripHrTargetNote } from '@/lib/plan/scrub-max-hr'
import type { PlanDraft } from './plan-schema'

const EASY_TYPES = ['easy', 'recovery', 'base', 'aerobic']
const TEMPO_TYPES = ['tempo', 'threshold']

/** The athlete's pace (s/km) for a session type, or null when unknown / not a pace-led type. */
export function paceForSession(sessionType: string, recap: TrainingRecap): number | null {
  const t = sessionType.trim().toLowerCase()
  const { easyPaceSPerKm: easy, tempoPaceSPerKm: tempo, longRunPaceSPerKm: long } = recap.typical
  if (t.includes('long')) return long ?? easy
  if (EASY_TYPES.some((k) => t.includes(k))) return easy
  if (TEMPO_TYPES.some((k) => t.includes(k))) return tempo
  return null
}

export function applyRecapTargets(plan: PlanDraft, recap: TrainingRecap): PlanDraft {
  return {
    ...plan,
    sessions: plan.sessions.map((s) => {
      let durationS = s.targetDurationS
      if (s.sportType === 'run' && s.targetDistanceM && s.targetDistanceM > 0) {
        const pace = paceForSession(s.sessionType, recap)
        if (pace) durationS = Math.round((s.targetDistanceM / 1000) * pace)
      }
      return { ...s, targetDurationS: durationS, description: stripHrTargetNote(s.description) ?? '' }
    }),
  }
}
