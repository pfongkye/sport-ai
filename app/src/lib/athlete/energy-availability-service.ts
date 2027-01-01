import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database, SportType } from '@/types/database'
import { addDays, dayBoundsEpoch, localDateInTz } from '@/lib/plan/dates'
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
 * resting, so resting energy is never counted twice):
 *   1. `running_net_cost`: sport `run` with a distance above 0 -> `runningEnergyNet(weight, km)`
 *      (net, Margaria 1963).
 *   2. `device_minus_resting`: `calories_kcal` above 0 and a duration above 0 -> the device value
 *      minus the resting energy of the same duration (Cunningham 1991 from `restingEnergy`, which
 *      the body fat input allows), never below 0. This ASSUMES the device value is gross (resting
 *      included). Garmin documents its activity total as active plus resting calories, and the FIT
 *      session `total_calories` is that total. For Strava the `calories` field is not documented as
 *      gross or active, and Strava says it keeps the active value for some sources (Apple Watch),
 *      so a Strava value may be counted low (references.md). Manual entries are treated as gross.
 *   3. otherwise `unknown`: the activity adds nothing and is counted in
 *      `quality.activitiesWithoutEnergy`. The exercise energy of that day is then a lower bound.
 * The distance rule needs no device value, so a run with both uses 1. A run with a distance is
 * priced with the CURRENT weight (see below), not the weight of that day.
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

export type MissingInput = 'body_fat' | 'weight' | 'food_logs'
export type ExerciseSource = 'running_net_cost' | 'device_minus_resting' | 'unknown'

export interface FoodLogInput {
  local_date: string | null
  macros: unknown
  items: unknown
}

export interface ActivityInput {
  id: string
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
  /** Net kcal, or null when the source is `unknown`. */
  kcal: number | null
}

export interface DayEntry {
  date: string
  /** True when at least one log of the day has a kcal value. */
  hasFoodLog: boolean
  /** Sum of the kcal of the logs with a value, null when none has one. */
  intakeKcal: number | null
  /** Sum of the known exercise energy of the day. A lower bound when `activitiesWithoutEnergy > 0`. */
  exerciseKcal: number
  activities: ActivityEnergy[]
  /** kcal/kg FFM/day for this day, null on a day without food logs. */
  kcalPerKgFfm: number | null
}

export type QualityNote =
  | 'days_without_food_logs'
  | 'logs_without_kcal'
  | 'activities_without_energy'
  | 'device_calories_assumed_gross'

export interface EnergyAvailabilityQuality {
  daysInWindow: number
  daysWithFoodLogs: number
  daysWithoutFoodLogs: string[]
  logsCounted: number
  logsWithoutKcal: number
  activitiesCounted: number
  activitiesWithoutEnergy: number
  exerciseSources: Record<ExerciseSource, number>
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
      /** Headline value: the average over the days with food logs (one day when days = 1). */
      average: EnergyAvailabilityEstimate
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

/** Pure: exercise energy of one activity, first source that applies (see the file header). */
export function activityEnergy(
  a: Pick<ActivityInput, 'id' | 'sport_type' | 'duration_s' | 'distance_m' | 'calories_kcal'>,
  weightKg: number,
  restingKcalPerDay: number
): ActivityEnergy {
  if (a.sport_type === 'run' && isNum(a.distance_m) && a.distance_m > 0) {
    const est = runningEnergyNet(weightKg, a.distance_m / 1000)
    if (est) return { id: a.id, source: 'running_net_cost', kcal: est.netKcal }
  }
  if (isNum(a.calories_kcal) && a.calories_kcal > 0 && isNum(a.duration_s) && a.duration_s > 0) {
    const resting = (restingKcalPerDay * a.duration_s) / 86400
    return {
      id: a.id,
      source: 'device_minus_resting',
      kcal: round1(Math.max(0, a.calories_kcal - resting)),
    }
  }
  return { id: a.id, source: 'unknown', kcal: null }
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
    unknown: 0,
  }
  const perDay: DayEntry[] = dates.map((date) => {
    const activities = input.activities
      .filter((a) => a.localDate === date)
      .map((a) => activityEnergy(a, weight.value, restingKcalPerDay))
    for (const a of activities) exerciseSources[a.source] += 1
    const exerciseKcal = round1(activities.reduce((s, a) => s + (a.kcal ?? 0), 0))
    const intakeKcal = intake.has(date) ? (intake.get(date) as number) : null
    const day =
      intakeKcal === null
        ? null
        : energyAvailability({ intakeKcal, exerciseKcal, ...ea(weight, bodyFat) })
    return {
      date,
      hasFoodLog: intakeKcal !== null,
      intakeKcal: intakeKcal === null ? null : Math.round(intakeKcal),
      exerciseKcal,
      activities,
      kcalPerKgFfm: day ? day.kcalPerKgFfm : null,
    }
  })

  const used = perDay.filter((d) => d.hasFoodLog)
  const meanIntake = used.reduce((s, d) => s + (intake.get(d.date) as number), 0) / used.length
  const meanExercise = used.reduce((s, d) => s + d.exerciseKcal, 0) / used.length
  const average = energyAvailability({
    intakeKcal: meanIntake,
    exerciseKcal: meanExercise,
    ...ea(weight, bodyFat),
  }) as EnergyAvailabilityEstimate

  const activitiesCounted = perDay.reduce((n, d) => n + d.activities.length, 0)
  const daysWithoutFoodLogs = perDay.filter((d) => !d.hasFoodLog).map((d) => d.date)
  const notes: QualityNote[] = []
  if (daysWithoutFoodLogs.length > 0) notes.push('days_without_food_logs')
  if (logsWithoutKcal > 0) notes.push('logs_without_kcal')
  if (exerciseSources.unknown > 0) notes.push('activities_without_energy')
  if (exerciseSources.device_minus_resting > 0) notes.push('device_calories_assumed_gross')

  return {
    status: 'ok',
    window,
    average,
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
  const [bodyFat, weightMetric, profile, logs, acts] = await Promise.all([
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
      .select('id, sport_type, started_at, duration_s, distance_m, calories_kcal')
      .eq('user_id', userId)
      .gte('started_at', new Date(fromSec * 1000).toISOString())
      .lt('started_at', new Date(toSec * 1000).toISOString()),
  ])
  if (profile.error) fail('profile lookup failed', profile.error)
  if (logs.error) fail('food log lookup failed', logs.error)
  if (acts.error) fail('activity lookup failed', acts.error)

  const profileWeight = profile.data?.weight_kg
  const weightKg: ValueFrom | null =
    isNum(profileWeight) && profileWeight > 0
      ? { value: profileWeight, source: 'profile' }
      : weightMetric

  const activities: ActivityInput[] = (
    (acts.data ?? []) as Array<Omit<ActivityInput, 'localDate'> & { started_at: string }>
  ).map((a) => ({
    id: a.id,
    sport_type: a.sport_type,
    duration_s: a.duration_s,
    distance_m: a.distance_m,
    calories_kcal: a.calories_kcal,
    localDate: localDateInTz(new Date(a.started_at), opts.tz),
  }))

  return computeEnergyAvailability({
    endDate,
    days,
    bodyFatPct: bodyFat,
    weightKg,
    foodLogs: (logs.data ?? []) as FoodLogInput[],
    activities,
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
