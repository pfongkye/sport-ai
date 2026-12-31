/**
 * Carbohydrate during exercise by session length (ACSM/AND/DC position stand 2016, Table 2).
 * Thomas DT, Erdman KA, Burke LM. J Acad Nutr Diet 2016;116(3):501-528,
 * doi:10.1016/j.jand.2015.12.006. Ranges, not orders: the stand tells athletes to practise the plan
 * and adjust it to gut comfort.
 *
 * The table's bands, and how this file closes their gaps and overlaps:
 * - under 45 min: none.
 * - 45-75 min: small amounts or a mouth rinse. 75 min belongs to this band.
 * - 1-2.5 h: 30-60 g/h. The table overlaps 60-75 min with the band above, so this band starts above 75 min.
 * - beyond 2.5-3 h: up to 90 g/h, from multiple transportable carbohydrates (glucose and fructose).
 *   The table gives "2.5-3 h" as a fuzzy start. The code starts it above 150 min (2.5 h), the
 *   earlier of the two, so 30-60 g/h never covers a session longer than 2.5 h.
 */
export type DuringBandId = 'none' | 'mouth_rinse' | 'moderate' | 'high'

export interface DuringExerciseCarbs {
  band: DuringBandId
  /** g/h of carbohydrate. Null for the bands that give no amount (none, mouth rinse). `min` is null for "up to". */
  gramsPerHour: { min: number | null; max: number } | null
  /** True when the stand names multiple transportable carbohydrates (glucose and fructose). */
  multipleTransportable: boolean
  source: string
}

export const DURING_EXERCISE_SOURCE =
  'Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-28 (ACSM/AND/DC position stand, Table 2). doi:10.1016/j.jand.2015.12.006'

/** Minutes of one session, or null for a missing or non-positive duration. */
export function duringExerciseCarbs(minutes: number | null | undefined): DuringExerciseCarbs | null {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) return null
  const source = DURING_EXERCISE_SOURCE
  if (minutes < 45) return { band: 'none', gramsPerHour: null, multipleTransportable: false, source }
  if (minutes <= 75) return { band: 'mouth_rinse', gramsPerHour: null, multipleTransportable: false, source }
  if (minutes <= 150) {
    return { band: 'moderate', gramsPerHour: { min: 30, max: 60 }, multipleTransportable: false, source }
  }
  return { band: 'high', gramsPerHour: { min: null, max: 90 }, multipleTransportable: true, source }
}
