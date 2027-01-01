/**
 * Device calories: is the calorie value of an activity a TOTAL (active + resting) or ACTIVE only?
 * (spec athlete-profile-body-map, Req 3.4, 9; docs/athlete-formulas.md "Device calories").
 *
 * WHY. Energy availability needs exercise energy ABOVE resting. Garmin documents its activity
 * Total Calories as active + resting, and the FIT `session.total_calories` is that total, so a FIT
 * value is gross and the resting energy of the duration is subtracted. Strava does not document
 * whether `calories` is gross or active (it keeps the active value for some sources), so the
 * service treats a Strava value as uncertain. This file compares the device value with what the
 * 2024 Adult Compendium of Physical Activities (Herrmann SD et al. J Sport Health Sci
 * 2024;13(1):6-12) gives for the same sport, duration and weight, and says whether the value looks
 * like a total, looks like active only, or cannot be told. The result is INFORMATION. Nothing here
 * switches the calculation: a range stays a range.
 *
 * MET. One MET is the energy of resting quietly, about 1 kcal per kg per hour in the Compendium.
 * Gross energy is therefore MET x kg x h and energy above resting is that minus the resting energy
 * of the same duration (`restingKcalPerHour` from the athlete's own resting energy, the same
 * figure the service subtracts from a device value).
 *
 * MET VALUES. Only the handful below, one per sport the app can tell apart, each with its
 * Compendium code. Status `secondary`: the primary table (pmc.ncbi.nlm.nih.gov PMC10818145,
 * pacompendium.com) could not be read when this was written (HTTP 403). Each value was read on
 * two to four pages that quote the 2024 Compendium, listed next to it. Read them against the
 * primary table before relying on them. This is not a copy of the Compendium table (its licence
 * statement was not read either, see docs/athlete-formulas.md).
 *
 * TOLERANCE. Both bands widen the MET estimate by +/-30% (`TOLERANCE`). This is an app choice.
 * Fuller D et al. (JMIR Mhealth Uhealth 2020;8(9):e18694, systematic review) found that no
 * wearable brand measured energy expenditure accurately. A secondary page quotes a mean absolute
 * percentage error of 9.9% to 57.4% across the studies it lists. 30% sits inside that range, so a
 * device value is not called a total or active when it is within what the error of the device
 * alone would explain.
 *
 * WHAT THIS CAN TELL. The gross band and the net band differ only by the resting energy of the
 * duration, about 10 to 15% of a typical session. That gap is smaller than the device error. A
 * device value is `looks_total` only in the thin slice above the top of the net band and
 * `looks_active` only in the thin slice below the bottom of the gross band. Most activities are
 * `inconclusive`. That is the honest result and the UI says so.
 */

export const TOLERANCE = 0.3
/** Classified = `looks_total` or `looks_active`. A summary needs at least this many. */
export const MIN_CLASSIFIED = 5
/** A summary needs at least this share of the classified activities on one side (4 of 5). */
export const MAJORITY_SHARE = 0.75

export interface Range {
  low: number
  high: number
}

export interface MetChoice {
  /** Compendium code. Null when the code was not read on any page. */
  code: string | null
  /** What the Compendium row describes, in the Compendium's words shortened. */
  label: string
  met: number
  status: 'secondary'
  /** Pages that quote the value (read 2025/26). */
  pages: string[]
}

const P = {
  zilo: 'calculatorzilo.com/bicycle-calorie-calculator',
  turnpro: 'howtoturnpro.com/nl/cycling/tools/cycling-calorie-calculator',
  bizbike: 'bizcalcs.com/calories-burned-biking',
  binbike: 'binarydecimal.com/tools/calories-burned-calculator/calories-burned-biking',
  gear: 'gearbiking.com/tools/cycling-calorie-calculator',
  askhi: 'askcalories.com/hi/activities/cycling',
  askar: 'askcalories.com/ar/activities/cycling',
  binlift: 'binarydecimal.com/tools/calories-burned-calculator/calories-burned-lifting-weights',
  adonis: 'adonisstack.com',
  counter: 'calorie-counter.net/activities/weight-training',
  calclib: 'calculatorlib.com/soccer-calories-burned-calculator',
  bizsoc: 'bizcalcs.com/calories-burned-playing-soccer',
}

/** Bicycling by speed. Upper edge in km/h (the Compendium gives mph: 10, 12, 14, 16, 20). */
const CYCLING: Array<{ upToKmh: number; choice: MetChoice }> = [
  {
    upToKmh: 16.09,
    choice: { code: '01010', label: 'bicycling, under 10 mph', met: 4.0, status: 'secondary', pages: [P.turnpro] },
  },
  {
    upToKmh: 19.31,
    choice: { code: '01020', label: 'bicycling, 10 to 11.9 mph', met: 6.8, status: 'secondary', pages: [P.zilo, P.bizbike, P.turnpro] },
  },
  {
    upToKmh: 22.53,
    choice: { code: '01030', label: 'bicycling, 12 to 13.9 mph', met: 8.0, status: 'secondary', pages: [P.binbike, P.gear, P.bizbike, P.turnpro] },
  },
  {
    upToKmh: 25.75,
    choice: { code: '01040', label: 'bicycling, 14 to 15.9 mph', met: 10.0, status: 'secondary', pages: [P.askhi, P.bizbike, P.turnpro] },
  },
  {
    // The pages give "16 to 19 mph" and "over 20 mph". The 19 to 20 mph gap is closed upward here.
    upToKmh: 32.19,
    choice: { code: '01050', label: 'bicycling, 16 to 19 mph', met: 12.0, status: 'secondary', pages: [P.askar, P.bizbike, P.turnpro] },
  },
  {
    upToKmh: Number.POSITIVE_INFINITY,
    choice: { code: '01060', label: 'bicycling, over 20 mph', met: 16.8, status: 'secondary', pages: [P.zilo, P.bizbike, P.turnpro] },
  },
]

const RESISTANCE: MetChoice = {
  code: '02054',
  label: 'resistance (weight) training, multiple exercises, 8 to 15 repetitions at varied resistance',
  met: 3.5,
  status: 'secondary',
  pages: [P.binlift, P.adonis, P.counter],
}

/** Soccer: the app's `football` does not say casual or competitive, so both values bound the band. */
const SOCCER_CASUAL: MetChoice = {
  code: null,
  label: 'soccer, casual',
  met: 7.0,
  status: 'secondary',
  pages: [P.calclib],
}
const SOCCER_COMPETITIVE: MetChoice = {
  code: null,
  label: 'soccer, competitive',
  met: 9.5,
  status: 'secondary',
  pages: [P.calclib, P.bizsoc],
}

export interface DeviceActivity {
  sport_type: string
  duration_s: number | null
  distance_m: number | null
}

export interface ExpectedActivityEnergy {
  /** Energy including resting, kcal. */
  grossRange: Range
  /** Energy above resting, kcal. */
  netRange: Range
  /** Compendium code, or null when it was not read (soccer). */
  metCode: string | null
  metValue: number
  /** Second MET when the sport has two rows that both fit (soccer), else equal to `metValue`. */
  metValueHigh: number
  tolerance: number
  source: 'compendium_2024_secondary'
  choices: MetChoice[]
}

const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
const round1 = (n: number) => Math.round(n * 10) / 10

/** Pure: the Compendium rows that fit the activity, or null (no mapping, or speed unknown). */
export function metChoices(a: DeviceActivity): MetChoice[] | null {
  if (a.sport_type === 'cycle') {
    if (!isNum(a.distance_m) || a.distance_m <= 0 || !isNum(a.duration_s) || a.duration_s <= 0) return null
    const kmh = a.distance_m / 1000 / (a.duration_s / 3600)
    const row = CYCLING.find((r) => kmh < r.upToKmh)
    return row ? [row.choice] : null
  }
  if (a.sport_type === 'gym') return [RESISTANCE]
  if (a.sport_type === 'football') return [SOCCER_CASUAL, SOCCER_COMPETITIVE]
  return null
}

/**
 * Pure: the energy the Compendium gives for the activity, as gross and net bands in kcal.
 * Null when the sport has no mapping, the duration or weight is missing, or cycling has no speed.
 * Running is not mapped: a run with a distance uses the net running cost and never reaches here.
 */
export function expectedActivityEnergy(
  a: DeviceActivity,
  weightKg: number | null | undefined,
  restingKcalPerHour: number | null | undefined
): ExpectedActivityEnergy | null {
  if (!isNum(weightKg) || weightKg <= 0) return null
  if (!isNum(restingKcalPerHour) || restingKcalPerHour < 0) return null
  if (!isNum(a.duration_s) || a.duration_s <= 0) return null
  const choices = metChoices(a)
  if (!choices) return null
  const hours = a.duration_s / 3600
  const metLow = Math.min(...choices.map((c) => c.met))
  const metHigh = Math.max(...choices.map((c) => c.met))
  const restKcal = restingKcalPerHour * hours
  const gross = (met: number) => met * weightKg * hours
  const net = (met: number) => Math.max(0, gross(met) - restKcal)
  return {
    grossRange: {
      low: round1(gross(metLow) * (1 - TOLERANCE)),
      high: round1(gross(metHigh) * (1 + TOLERANCE)),
    },
    netRange: {
      low: round1(net(metLow) * (1 - TOLERANCE)),
      high: round1(net(metHigh) * (1 + TOLERANCE)),
    },
    metCode: choices.length === 1 ? choices[0].code : null,
    metValue: metLow,
    metValueHigh: metHigh,
    tolerance: TOLERANCE,
    source: 'compendium_2024_secondary',
    choices,
  }
}

export type DeviceCaloriesClass = 'looks_total' | 'looks_active' | 'inconclusive'

export interface DeviceCaloriesClassification {
  result: DeviceCaloriesClass
  deviceKcal: number
  /** Resting energy of the activity's duration, kcal. */
  restingKcal: number
  grossRange: Range
  netRange: Range
  inGrossBand: boolean
  inNetBand: boolean
}

const within = (v: number, r: Range) => v >= r.low && v <= r.high

/**
 * Pure: `looks_total` when the device value is inside the gross band and outside the net band,
 * `looks_active` when it is inside the net band and outside the gross band, else `inconclusive`
 * (inside both, or inside neither). Band edges count as inside. See the file header for why most
 * activities end `inconclusive`.
 */
export function classifyDeviceCalories(
  deviceKcal: number,
  expected: ExpectedActivityEnergy,
  restingKcal: number
): DeviceCaloriesClassification {
  const inGrossBand = within(deviceKcal, expected.grossRange)
  const inNetBand = within(deviceKcal, expected.netRange)
  const result: DeviceCaloriesClass =
    inGrossBand && !inNetBand ? 'looks_total' : inNetBand && !inGrossBand ? 'looks_active' : 'inconclusive'
  return {
    result,
    deviceKcal,
    restingKcal: round1(restingKcal),
    grossRange: expected.grossRange,
    netRange: expected.netRange,
    inGrossBand,
    inNetBand,
  }
}

export type DeviceCaloriesSummaryLabel = 'mostly_total' | 'mostly_active' | 'unclear'

export interface DeviceCaloriesAggregate {
  looksTotal: number
  looksActive: number
  /** Inside both bands or inside neither. */
  inconclusive: number
  /** No Compendium mapping or missing inputs: no band could be built. */
  notClassifiable: number
  /** Activities counted: the four numbers above. */
  total: number
  summary: DeviceCaloriesSummaryLabel
  minClassified: number
  majorityShare: number
  tolerance: number
}

/**
 * Pure: counts and a summary label. `mostly_total` or `mostly_active` only when at least
 * `MIN_CLASSIFIED` activities are classified (total or active) and at least `MAJORITY_SHARE` of
 * them agree. Otherwise `unclear`. Information only: the calculation never switches on it.
 */
export function summarizeDeviceCalories(
  items: Array<DeviceCaloriesClass | 'not_classifiable'>
): DeviceCaloriesAggregate {
  const count = (k: string) => items.filter((i) => i === k).length
  const looksTotal = count('looks_total')
  const looksActive = count('looks_active')
  const classified = looksTotal + looksActive
  let summary: DeviceCaloriesSummaryLabel = 'unclear'
  if (classified >= MIN_CLASSIFIED) {
    if (looksTotal / classified >= MAJORITY_SHARE) summary = 'mostly_total'
    else if (looksActive / classified >= MAJORITY_SHARE) summary = 'mostly_active'
  }
  return {
    looksTotal,
    looksActive,
    inconclusive: count('inconclusive'),
    notClassifiable: count('not_classifiable'),
    total: items.length,
    summary,
    minClassified: MIN_CLASSIFIED,
    majorityShare: MAJORITY_SHARE,
    tolerance: TOLERANCE,
  }
}
