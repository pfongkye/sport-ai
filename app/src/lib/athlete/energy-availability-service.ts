import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, SportType } from '@/types/database'
import { addDays, dayBoundsEpoch, localDateInTz } from '@/lib/plan/dates'
import {
  classifyDeviceCalories,
  expectedActivityEnergy,
  summarizeDeviceCalories,
  type DeviceCaloriesAggregate,
  type DeviceCaloriesClassification,
} from './device-calories'
import { eaPosition, showsClinicianLine, type EaPosition } from './ea-position'
import {
  ENERGY_AVAILABILITY_REFERENCE_POINTS,
  energyAvailability,
  restingEnergy,
  runningEnergyNet,
  type EnergyAvailabilityEstimate,
} from './formulas'

/**
 * Energy availability from the athlete's food logs and activities (spec athlete-profile-body-map,
 * Req 3.4, 7.1, 7.6, 9.1). Formula: `energyAvailability` in `formulas.ts`.
 *
 * WINDOW. The result covers `days` complete local days that end YESTERDAY (default 7). Today is
 * left out because the food log of a running day is incomplete and would read as a low intake.
 * Food logs are noisy (the stand says records under-report intake), so the headline value is the
 * average over the days that have food logs, and every day is returned as well. With `days = 1`
 * the headline value is the single day's value (the stand's worked example).
 *
 * AVERAGE. A day with no food log has an UNKNOWN intake, not a zero intake. It is left out of the
 * average (its activities too) and listed in `quality.daysWithoutFoodLogs`. The average is
 * energyAvailability(mean intake of the logged days, mean exercise energy of the same days, ...).
 *
 * INTAKE. Sum of `macros.kcal` of the day's CONFIRMED `nutrition_logs` (`local_date` is the
 * athlete's day, migration 024). A log counts only when it has a numeric kcal value. A log with
 * `macros` null, a non-numeric kcal, or kcal 0 while every item is unmatched (no food data) has
 * no value: it adds nothing and is counted in `quality.logsWithoutKcal`. Nothing is estimated.
 *
 * EXERCISE ENERGY, per activity, first source that applies (exercise energy is the cost ABOVE
 * resting, so resting energy is never counted twice). Energy is a RANGE {low, high} in kcal; it is
 * a single value (low = high) unless the source is uncertain.
 *   1. `running_net_cost`: sport `run` with a distance above 0 -> `runningEnergyNet(weight, km)`
 *      (net, Margaria 1963). No device value is used.
 *   2. With `calories_kcal` above 0 and a duration above 0, by activity source:
 *      - `upload_fit` and `garmin`: `device_minus_resting`, basis `confirmed_gross`. Garmin
 *        documents its activity Total Calories as active + resting and the FIT session
 *        `total_calories` is that total, so the resting energy of the same duration (Cunningham
 *        1991 from `restingEnergy`) is subtracted, never below 0.
 *      - `strava`: `device_uncertain`. Strava does not document whether `calories` includes
 *        resting energy (it keeps the active value for some sources, for example Apple Watch).
 *        Energy is the range [device - resting, device]: the low end reads the value as a total,
 *        the high end reads it as active only.
 *      - `upload_tcx`, `manual` and any other source: `device_minus_resting`, basis
 *        `assumed_gross`. Not checked for TCX; recorded in `quality.deviceBasis` and a note.
 *   3. otherwise `unknown`: the activity adds nothing and is counted in
 *      `quality.activitiesWithoutEnergy`. The exercise energy of that day is then a lower bound.
 * A run with a distance is priced with the CURRENT weight (see below), not the weight of that day.
 *
 * RANGE. Exercise energy of a day is the sum of the activity ranges. Energy availability of the day
 * and of the window is then {low, high}: `low` uses the HIGH exercise energy, `high` uses the LOW.
 * `point` is the value when low = high and null otherwise. `average` (the formula result with its
 * inputs) is computed at the low exercise energy, so it equals the value before this change; read
 * `availability` for the shown number. The position against 45 and 30 is in `position`
 * (`ea-position.ts`). `deviceCalories` summarizes the classification of each Strava value over the
 * last `DEVICE_HISTORY_DAYS` days (`device-calories.ts`), with today's weight and resting energy. It is
 * information only: the calculation never switches on it. With fewer than `MIN_CLASSIFIED` activities
 * that look like a total or like active only, it stays 'unclear'. Logs carry counts only, never values.
 *
 * INPUTS. Body fat: latest `body_fat_pct` metric, read only with an active `health_data` consent
 * (migration 035). Weight: the current weight, `profiles.weight_kg` (AGENTS.md #129: the value the
 * plan and nutrition use, kept when the consent is withdrawn); when it is empty the latest
 * `weight_kg` metric. Without consent the result is `unavailable` / `consent` and body fat is not
 * read. Missing body fat, weight or food logs gives `unavailable` / `missing_inputs`.
 *
 * No pass or fail verdict anywhere: the reference points are data (45 and 30).
 */

type Client = SupabaseClient<Database>

export const DEFAULT_WINDOW_DAYS = 7
export const MAX_WINDOW_DAYS = 28
/**
 * Days of Strava activities read for the total-or-active check. Longer than the energy availability
 * window so the check has enough activities; below `MIN_CLASSIFIED` it stays 'unclear'.
 */
export const DEVICE_HISTORY_DAYS = 90

export type MissingInput = 'body_fat' | 'weight' | 'food_logs'
export type ExerciseSource =
  | 'running_net_cost'
  | 'device_minus_resting'
  | 'device_uncertain'
  | 'unknown'
/** How sure we are that the device value includes resting energy. */
export type DeviceBasis = 'confirmed_gross' | 'assumed_gross' | 'uncertain'
export interface KcalRange {
  low: number
  high: number
}
/** Energy availability, kcal/kg fat-free mass/day. `point` is the value when low = high, else null. */
export interface AvailabilityRange extends KcalRange {
  point: number | null
}

export interface FoodLogInput {
  local_date: string | null
  macros: unknown
  items: unknown
}

export interface ActivityInput {
  id: string
  /** `activities.source`: `upload_fit`, `strava`, ... */
  source: string
  sport_type: SportType | string
  /** The athlete's local day of `started_at`. */
  localDate: string
  duration_s: number | null
  distance_m: number | null
  calories_kcal: number | null
}

export interface ValueFrom {
  value: number
  source: 'profile' | 'athlete_metric'
  /** `YYYY-MM-DD` of the metric row. Absent for the profile weight. */
  date?: string
}

export interface ActivityEnergy {
  id: string
  source: ExerciseSource
  /** Net kcal as a range (low = high when certain), or null when the source is `unknown`. */
  kcal: KcalRange | null
  /** Set when a device value was used. */
  deviceBasis: DeviceBasis | null
  /** Strava only: the total-or-active check, or 'not_classifiable' when no band could be built. */
  deviceCalories: DeviceCaloriesClassification | 'not_classifiable' | null
}

export interface DayEntry {
  date: string
  /** True when at least one log of the day has a kcal value. */
  hasFoodLog: boolean
  /** Sum of the kcal of the logs with a value, null when none has one. */
  intakeKcal: number | null
  /** Sum of the known exercise energy of the day. A lower bound when `activitiesWithoutEnergy > 0`. */
  exerciseKcal: KcalRange
  activities: ActivityEnergy[]
  /** kcal/kg FFM/day for this day, null on a day without food logs. */
  availability: AvailabilityRange | null
}

export type QualityNote =
  | 'days_without_food_logs'
  | 'logs_without_kcal'
  | 'activities_without_energy'
  | 'device_calories_assumed_gross'
  | 'device_calories_uncertain'

export interface EnergyAvailabilityQuality {
  daysInWindow: number
  daysWithFoodLogs: number
  daysWithoutFoodLogs: string[]
  logsCounted: number
  logsWithoutKcal: number
  activitiesCounted: number
  activitiesWithoutEnergy: number
  exerciseSources: Record<ExerciseSource, number>
  deviceBasis: Record<DeviceBasis, number>
  notes: QualityNote[]
}

export interface EnergyAvailabilityWindow {
  startDate: string
  endDate: string
  days: number
}

export type EnergyAvailabilityResult =
  | {
      status: 'unavailable'
      reason: 'consent' | 'missing_inputs'
      missing: MissingInput[]
      window: EnergyAvailabilityWindow
    }
  | {
      status: 'ok'
      window: EnergyAvailabilityWindow
      /**
       * The formula result (inputs, source) of the average over the days with food logs, computed at
       * the LOW exercise energy. Its `kcalPerKgFfm` is `availability.high`. Show `availability`.
       */
      average: EnergyAvailabilityEstimate
      /** Headline value or range: the average over the days with food logs (one day when days = 1). */
      availability: AvailabilityRange
      /** Exercise energy behind `availability`, daily mean over the days with food logs. */
      exerciseKcal: KcalRange
      /** Where `availability` sits against 45 and 30. Position only, no verdict. */
      position: EaPosition
      /** True when the LOW end of `availability` is below 30: the UI shows the clinician line. */
      belowImpairedReference: boolean
      /**
       * Strava calories: the total-or-active check over the last `historyDays` days (the window
       * itself when no history was passed). Information only: it never changes `availability`.
       */
      deviceCalories: DeviceCaloriesAggregate & { historyDays: number }
      daysUsed: number
      perDay: DayEntry[]
      referencePoints: typeof ENERGY_AVAILABILITY_REFERENCE_POINTS
      inputs: {
        bodyFatPct: ValueFrom
        weightKg: ValueFrom
        restingKcalPerDay: number
      }
      quality: EnergyAvailabilityQuality
    }

export class EnergyAvailabilityQueryError extends Error {
  constructor(
    readonly label: string,
    /** Postgres or PostgREST code only. The message is never kept (it can contain a row). */
    readonly pg: string | null
  ) {
    super(label)
    this.name = 'EnergyAvailabilityQueryError'
  }
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const round1 = (n: number) => Math.round(n * 10) / 10

/** Pure: the kcal of one food log, or null when the log has no value. */
export function logKcal(log: Pick<FoodLogInput, 'macros' | 'items'>): number | null {
  const m = log.macros as { kcal?: unknown } | null | undefined
  if (!m || typeof m !== 'object') return null
  const kcal = typeof m.kcal === 'number' ? m.kcal : Number.NaN
  if (!Number.isFinite(kcal) || kcal < 0) return null
  if (kcal === 0 && Array.isArray(log.items) && log.items.length > 0) {
    const allUnmatched = (log.items as Array<{ macros?: unknown } | null>).every((i) => !i?.macros)
    if (allUnmatched) return null
  }
  return kcal
}

const CONFIRMED_GROSS_SOURCES = new Set(['upload_fit', 'garmin'])

/** Pure: exercise energy of one activity, first source that applies (see the file header). */
export function activityEnergy(
  a: Pick<
    ActivityInput,
    'id' | 'source' | 'sport_type' | 'duration_s' | 'distance_m' | 'calories_kcal'
  >,
  weightKg: number,
  restingKcalPerDay: number
): ActivityEnergy {
  if (a.sport_type === 'run' && isNum(a.distance_m) && a.distance_m > 0) {
    const est = runningEnergyNet(weightKg, a.distance_m / 1000)
    if (est) {
      const kcal = est.netKcal
      return {
        id: a.id,
        source: 'running_net_cost',
        kcal: { low: kcal, high: kcal },
        deviceBasis: null,
        deviceCalories: null,
      }
    }
  }
  if (isNum(a.calories_kcal) && a.calories_kcal > 0 && isNum(a.duration_s) && a.duration_s > 0) {
    const resting = (restingKcalPerDay * a.duration_s) / 86400
    const totalReading = round1(Math.max(0, a.calories_kcal - resting))
    if (a.source === 'strava') {
      const expected = expectedActivityEnergy(a, weightKg, restingKcalPerDay / 24)
      return {
        id: a.id,
        source: 'device_uncertain',
        // Low end: the value is a total. High end: the value is active only (already net).
        kcal: { low: totalReading, high: round1(a.calories_kcal) },
        deviceBasis: 'uncertain',
        deviceCalories: expected
          ? classifyDeviceCalories(a.calories_kcal, expected, resting)
          : 'not_classifiable',
      }
    }
    return {
      id: a.id,
      source: 'device_minus_resting',
      kcal: { low: totalReading, high: totalReading },
      deviceBasis: CONFIRMED_GROSS_SOURCES.has(a.source) ? 'confirmed_gross' : 'assumed_gross',
      deviceCalories: null,
    }
  }
  return { id: a.id, source: 'unknown', kcal: null, deviceBasis: null, deviceCalories: null }
}

/** Pure: the dates `endDate - days + 1 ... endDate`. */
export function windowDates(endDate: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(endDate, i - days + 1))
}

export interface ComputeInput {
  endDate: string
  days: number
  bodyFatPct: ValueFrom | null
  weightKg: ValueFrom | null
  foodLogs: FoodLogInput[]
  activities: ActivityInput[]
  /**
   * Strava activities of the last `DEVICE_HISTORY_DAYS` days, for the total-or-active check only.
   * Absent: the check uses the window activities.
   */
  deviceHistory?: { days: number; activities: ActivityInput[] }
}

type DeviceClassItem = 'looks_total' | 'looks_active' | 'inconclusive' | 'not_classifiable'

function deviceClassOf(a: ActivityEnergy): DeviceClassItem | null {
  if (a.source !== 'device_uncertain') return null
  return a.deviceCalories === 'not_classifiable' || !a.deviceCalories
    ? 'not_classifiable'
    : a.deviceCalories.result
}

/** Pure: everything after the reads. The consent check happens before, in `loadEnergyAvailability`. */
export function computeEnergyAvailability(input: ComputeInput): EnergyAvailabilityResult {
  const dates = windowDates(input.endDate, input.days)
  const window: EnergyAvailabilityWindow = {
    startDate: dates[0],
    endDate: input.endDate,
    days: input.days,
  }
  const inWindow = new Set(dates)

  // Intake per day.
  const intake = new Map<string, number>()
  let logsCounted = 0
  let logsWithoutKcal = 0
  for (const log of input.foodLogs) {
    if (!log.local_date || !inWindow.has(log.local_date)) continue
    const kcal = logKcal(log)
    if (kcal === null) {
      logsWithoutKcal += 1
      continue
    }
    logsCounted += 1
    intake.set(log.local_date, (intake.get(log.local_date) ?? 0) + kcal)
  }

  const missing: MissingInput[] = []
  if (!input.bodyFatPct) missing.push('body_fat')
  if (!input.weightKg) missing.push('weight')
  if (intake.size === 0) missing.push('food_logs')
  if (missing.length > 0) {
    return { status: 'unavailable', reason: 'missing_inputs', missing, window }
  }
  const bodyFat = input.bodyFatPct as ValueFrom
  const weight = input.weightKg as ValueFrom

  const rest = restingEnergy({ weightKg: weight.value, bodyFatPct: bodyFat.value })
  if (
    !rest ||
    energyAvailability({ intakeKcal: 0, exerciseKcal: 0, ...ea(weight, bodyFat) }) === null
  ) {
    // Stored values are inside the SQL bounds, so this only happens with a bad row.
    return { status: 'unavailable', reason: 'missing_inputs', missing: ['body_fat'], window }
  }
  const restingKcalPerDay = rest.range.min

  const exerciseSources: Record<ExerciseSource, number> = {
    running_net_cost: 0,
    device_minus_resting: 0,
    device_uncertain: 0,
    unknown: 0,
  }
  const deviceBasis: Record<DeviceBasis, number> = {
    confirmed_gross: 0,
    assumed_gross: 0,
    uncertain: 0,
  }
  const stravaClasses: DeviceClassItem[] = []
  const availabilityOf = (intakeKcal: number, ex: KcalRange): AvailabilityRange | null => {
    const lowEx = energyAvailability({ intakeKcal, exerciseKcal: ex.high, ...ea(weight, bodyFat) })
    const highEx = energyAvailability({ intakeKcal, exerciseKcal: ex.low, ...ea(weight, bodyFat) })
    if (!lowEx || !highEx) return null
    const low = lowEx.kcalPerKgFfm
    const high = highEx.kcalPerKgFfm
    return { low, high, point: low === high ? low : null }
  }
  const perDay: DayEntry[] = dates.map((date) => {
    const activities = input.activities
      .filter((a) => a.localDate === date)
      .map((a) => activityEnergy(a, weight.value, restingKcalPerDay))
    for (const a of activities) {
      exerciseSources[a.source] += 1
      if (a.deviceBasis) deviceBasis[a.deviceBasis] += 1
      const c = deviceClassOf(a)
      if (c) stravaClasses.push(c)
    }
    const exerciseKcal: KcalRange = {
      low: round1(activities.reduce((s, a) => s + (a.kcal?.low ?? 0), 0)),
      high: round1(activities.reduce((s, a) => s + (a.kcal?.high ?? 0), 0)),
    }
    const intakeKcal = intake.has(date) ? (intake.get(date) as number) : null
    return {
      date,
      hasFoodLog: intakeKcal !== null,
      intakeKcal: intakeKcal === null ? null : Math.round(intakeKcal),
      exerciseKcal,
      activities,
      availability: intakeKcal === null ? null : availabilityOf(intakeKcal, exerciseKcal),
    }
  })

  const used = perDay.filter((d) => d.hasFoodLog)
  const meanIntake = used.reduce((s, d) => s + (intake.get(d.date) as number), 0) / used.length
  const meanExercise: KcalRange = {
    low: used.reduce((s, d) => s + d.exerciseKcal.low, 0) / used.length,
    high: used.reduce((s, d) => s + d.exerciseKcal.high, 0) / used.length,
  }
  const average = energyAvailability({
    intakeKcal: meanIntake,
    exerciseKcal: meanExercise.low,
    ...ea(weight, bodyFat),
  }) as EnergyAvailabilityEstimate
  const availability = availabilityOf(meanIntake, meanExercise) as AvailabilityRange

  // The history uses today's weight and resting energy for every activity (the same inputs as the window).
  const historyClasses = input.deviceHistory
    ? input.deviceHistory.activities
        .filter((a) => a.source === 'strava')
        .map((a) => deviceClassOf(activityEnergy(a, weight.value, restingKcalPerDay)))
        .filter((c): c is DeviceClassItem => c !== null)
    : stravaClasses

  const activitiesCounted = perDay.reduce((n, d) => n + d.activities.length, 0)
  const daysWithoutFoodLogs = perDay.filter((d) => !d.hasFoodLog).map((d) => d.date)
  const notes: QualityNote[] = []
  if (daysWithoutFoodLogs.length > 0) notes.push('days_without_food_logs')
  if (logsWithoutKcal > 0) notes.push('logs_without_kcal')
  if (exerciseSources.unknown > 0) notes.push('activities_without_energy')
  if (deviceBasis.assumed_gross > 0) notes.push('device_calories_assumed_gross')
  if (deviceBasis.uncertain > 0) notes.push('device_calories_uncertain')

  return {
    status: 'ok',
    window,
    average,
    availability,
    exerciseKcal: { low: round1(meanExercise.low), high: round1(meanExercise.high) },
    position: eaPosition(availability),
    belowImpairedReference: showsClinicianLine(availability),
    deviceCalories: {
      ...summarizeDeviceCalories(historyClasses),
      historyDays: input.deviceHistory?.days ?? input.days,
    },
    daysUsed: used.length,
    perDay,
    referencePoints: ENERGY_AVAILABILITY_REFERENCE_POINTS,
    inputs: { bodyFatPct: bodyFat, weightKg: weight, restingKcalPerDay },
    quality: {
      daysInWindow: input.days,
      daysWithFoodLogs: used.length,
      daysWithoutFoodLogs,
      logsCounted,
      logsWithoutKcal,
      activitiesCounted,
      activitiesWithoutEnergy: exerciseSources.unknown,
      exerciseSources,
      deviceBasis,
      notes,
    },
  }
}

function ea(weight: ValueFrom, bodyFat: ValueFrom) {
  return { weightKg: weight.value, bodyFatPct: bodyFat.value }
}

function fail(label: string, error: { code?: string } | null): never {
  throw new EnergyAvailabilityQueryError(label, error?.code ?? null)
}

/**
 * Reads with the signed-in client (RLS) and computes. Every query filters on `userId` as well.
 * Throws `EnergyAvailabilityQueryError` (code only) when a read fails, for example when migration
 * 035 is not applied. `tz` is the athlete's IANA zone; `now` is a parameter so tests own the clock.
 */
export async function loadEnergyAvailability(
  supabase: Client,
  userId: string,
  opts: { days?: number; tz: string; now?: Date }
): Promise<EnergyAvailabilityResult> {
  const days = Math.min(Math.max(Math.trunc(opts.days ?? DEFAULT_WINDOW_DAYS), 1), MAX_WINDOW_DAYS)
  const endDate = addDays(localDateInTz(opts.now ?? new Date(), opts.tz), -1)
  const startDate = addDays(endDate, -days + 1)
  const window: EnergyAvailabilityWindow = { startDate, endDate, days }

  const consent = await supabase
    .from('health_consents')
    .select('id')
    .eq('user_id', userId)
    .eq('kind', 'health_data')
    .is('withdrawn_at', null)
    .limit(1)
  if (consent.error) fail('consent lookup failed', consent.error)
  if (!consent.data?.length) {
    return { status: 'unavailable', reason: 'consent', missing: ['body_fat'], window }
  }

  const fromSec = dayBoundsEpoch(startDate, opts.tz)[0]
  const toSec = dayBoundsEpoch(endDate, opts.tz)[1]
  const historyStart = addDays(endDate, -DEVICE_HISTORY_DAYS + 1)
  const historyFromSec = dayBoundsEpoch(historyStart, opts.tz)[0]
  const [bodyFat, weightMetric, profile, logs, acts, history] = await Promise.all([
    latestMetric(supabase, userId, 'body_fat_pct'),
    latestMetric(supabase, userId, 'weight_kg'),
    supabase.from('profiles').select('weight_kg').eq('id', userId).maybeSingle(),
    supabase
      .from('nutrition_logs')
      .select('local_date, macros, items')
      .eq('user_id', userId)
      .eq('status', 'confirmed')
      .gte('local_date', startDate)
      .lte('local_date', endDate),
    supabase
      .from('activities')
      .select('id, source, sport_type, started_at, duration_s, distance_m, calories_kcal')
      .eq('user_id', userId)
      .gte('started_at', new Date(fromSec * 1000).toISOString())
      .lt('started_at', new Date(toSec * 1000).toISOString()),
    supabase
      .from('activities')
      .select('id, source, sport_type, started_at, duration_s, distance_m, calories_kcal')
      .eq('user_id', userId)
      .eq('source', 'strava')
      .gte('started_at', new Date(historyFromSec * 1000).toISOString())
      .lt('started_at', new Date(toSec * 1000).toISOString()),
  ])
  if (profile.error) fail('profile lookup failed', profile.error)
  if (logs.error) fail('food log lookup failed', logs.error)
  if (acts.error) fail('activity lookup failed', acts.error)
  if (history.error) fail('activity history lookup failed', history.error)

  const profileWeight = profile.data?.weight_kg
  const weightKg: ValueFrom | null =
    isNum(profileWeight) && profileWeight > 0
      ? { value: profileWeight, source: 'profile' }
      : weightMetric

  type ActivityRow = Omit<ActivityInput, 'localDate'> & { started_at: string }
  const toInput = (a: ActivityRow): ActivityInput => ({
    id: a.id,
    source: a.source,
    sport_type: a.sport_type,
    duration_s: a.duration_s,
    distance_m: a.distance_m,
    calories_kcal: a.calories_kcal,
    localDate: localDateInTz(new Date(a.started_at), opts.tz),
  })
  const activities = ((acts.data ?? []) as ActivityRow[]).map(toInput)

  return computeEnergyAvailability({
    endDate,
    days,
    bodyFatPct: bodyFat,
    weightKg,
    foodLogs: (logs.data ?? []) as FoodLogInput[],
    activities,
    deviceHistory: {
      days: DEVICE_HISTORY_DAYS,
      activities: ((history.data ?? []) as ActivityRow[]).map(toInput),
    },
  })
}

async function latestMetric(
  supabase: Client,
  userId: string,
  metric: 'body_fat_pct' | 'weight_kg'
): Promise<ValueFrom | null> {
  const { data, error } = await supabase
    .from('athlete_metrics')
    .select('date, value')
    .eq('user_id', userId)
    .eq('metric', metric)
    .order('date', { ascending: false })
    .limit(1)
  if (error) fail(`${metric} lookup failed`, error)
  const row = data?.[0] as { date: string; value: number | string } | undefined
  if (!row) return null
  const value = Number(row.value)
  return Number.isFinite(value) ? { value, source: 'athlete_metric', date: row.date } : null
}
