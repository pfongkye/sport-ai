/**
 * Exposure hint and day-after prompt (spec: .kiro/specs/athlete-profile-body-map, Req 4.11, 4.12).
 * Pure functions, no I/O. Nothing here is stored or sent to an AI.
 */
import { classifyDayType, type DaySession } from '@/lib/nutrition/day-type'
import { isHardSession } from '@/lib/plan/replan-rules'
import { addDays } from '@/lib/plan/dates'
import type { MuscleSubArea } from './regions'

/**
 * Muscle sub-areas shaded after a session, by `sport_type` (Req 4.11).
 * - run: Hamner SR, Seth A, Delp SL. J Biomech 2010;43(14):2709-16. A running simulation at set
 *   speeds. The quadriceps contribute most to braking and support early in stance. The soleus and
 *   gastrocnemius contribute most to propulsion and support late in stance. It ranks muscle
 *   contribution. It does not measure soreness, damage or load over a session.
 * - cycle: quadriceps is the candidate, but no source was read. The hint is OFF for cycling
 *   (Decision 8) until a source is read and approved. Switch it on by changing
 *   CYCLING_EXPOSURE_ENABLED after that approval.
 * - football, gym, other: no source, no hint.
 */
export const CYCLING_EXPOSURE_ENABLED = false

const CYCLING_CANDIDATE_SUB_AREAS: readonly MuscleSubArea[] = ['quadriceps']

const RUN_SUB_AREAS: readonly MuscleSubArea[] = ['quadriceps', 'gastrocnemius', 'soleus']

export const EXPOSURE_BY_SPORT: Readonly<Record<string, readonly MuscleSubArea[]>> = {
  run: RUN_SUB_AREAS,
  cycle: CYCLING_EXPOSURE_ENABLED ? CYCLING_CANDIDATE_SUB_AREAS : [],
  football: [],
  gym: [],
  other: [],
}

/** Sub-areas to shade for a session of this `sport_type`. Unknown types give none. */
export function exposureForActivity(
  sportType: string | null | undefined
): readonly MuscleSubArea[] {
  if (!sportType || !Object.prototype.hasOwnProperty.call(EXPOSURE_BY_SPORT, sportType)) return []
  return EXPOSURE_BY_SPORT[sportType]
}

/** A session done on day D, with the fields the two existing classifiers read. */
export type DoneSession = DaySession & { session_type?: string | null }

/**
 * Day-after prompt (Req 4.12). `sessionsOnDayD` are the sessions done on `dayD` (local date).
 * The prompt is due on D + 1 only. Day D qualifies when `classifyDayType` returns `long` or
 * `quality`, or any session is `isHardSession`. Gym never qualifies. Skipped sessions do not count.
 * `regionHintSubAreas` lists the sub-areas of the sessions, for naming the regions in the prompt.
 */
export function dayAfterPromptDue(input: {
  sessionsOnDayD: readonly DoneSession[] | null | undefined
  dayD: string
  today: string
}): { due: boolean; subAreas: MuscleSubArea[] } {
  const none = { due: false, subAreas: [] as MuscleSubArea[] }
  if (input.today !== addDays(input.dayD, 1)) return none
  const sessions = (input.sessionsOnDayD ?? []).filter((s) => s.status !== 'skipped')
  const dayType = classifyDayType(sessions)
  const qualifies =
    dayType === 'long' ||
    dayType === 'quality' ||
    sessions.some((s) =>
      isHardSession({
        sport_type: s.sport_type,
        session_type: s.session_type ?? null,
        target_hr_zone: s.target_hr_zone ?? null,
      })
    )
  if (!qualifies) return none
  const subAreas = [...new Set(sessions.flatMap((s) => exposureForActivity(s.sport_type)))]
  return { due: true, subAreas }
}
