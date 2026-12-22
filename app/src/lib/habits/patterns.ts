import { addDays, localDateInTz, mondayOf, weekdayIndex } from '@/lib/plan/dates'
import type { SportType } from '@/types/database'

/** The activity columns the pattern extraction reads. */
export interface PatternActivity {
  started_at: string
  sport_type: SportType | string
  distance_m: number | null
  duration_s: number | null
  avg_hr_bpm: number | null
  rpe: number | null
  training_load: number | null
}

export type TimeOfDay = 'morning' | 'midday' | 'evening' | 'night'

export interface SessionTypical {
  sport: string
  /** Weekday index, Monday = 0. Null for the sport-wide figure. */
  weekday: number | null
  count: number
  medianDurationS: number | null
  medianDistanceM: number | null
}

export interface HabitPatterns {
  /** False while history is too thin to say anything about habits. Consumers must not lean on the rest. */
  reliable: boolean
  reason: string | null
  windowDays: number
  sessionCount: number
  /** Complete Monday-to-Sunday weeks inside the window. */
  weeksObserved: number
  /** Sessions per weekday, Monday = 0. */
  weekdayHistogram: number[]
  timeOfDayHistogram: Record<TimeOfDay, number>
  typicalSessions: SessionTypical[]
  weeklyVolume: {
    meanDistanceM: number
    meanDurationS: number
    /** Second half of the observed weeks versus the first half, +-15% counts as a move. */
    trend: 'up' | 'flat' | 'down' | null
  }
  consistency: {
    sessionsPerWeek: number
    /** Share of observed weeks that had at least one session, 0..1. */
    activeWeeksRatio: number
  }
  /** Weekday (Monday = 0) that most often holds the longest run of a week; null if no clear habit. */
  preferredLongRunDay: number | null
  /** Weekdays (Monday = 0) with a session in at most 10% of observed weeks. */
  restDays: number[]
}

export interface PatternOptions {
  tz: string
  /** The athlete's local date, YYYY-MM-DD. */
  today: string
  windowDays?: number
}

export const MIN_SESSIONS_FOR_HABITS = 12
export const MIN_WEEKS_FOR_HABITS = 4
const DEFAULT_WINDOW_DAYS = 90
const TREND_BAND = 0.15
const REST_DAY_MAX_SHARE = 0.1

const emptyTod = (): Record<TimeOfDay, number> => ({ morning: 0, midday: 0, evening: 0, night: 0 })

/** Hour bucket: morning 5-11, midday 11-16, evening 16-22, night otherwise. */
export function timeOfDayOf(hour: number): TimeOfDay {
  if (hour >= 5 && hour < 11) return 'morning'
  if (hour >= 11 && hour < 16) return 'midday'
  if (hour >= 16 && hour < 22) return 'evening'
  return 'night'
}

function localParts(iso: string, tz: string): { date: string; hour: number } | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  let hour = 0
  try {
    const h = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .find((p) => p.type === 'hour')?.value
    hour = Number(h ?? 0)
  } catch {
    hour = d.getUTCHours()
  }
  return { date: localDateInTz(d, tz), hour: Number.isFinite(hour) ? hour % 24 : 0 }
}

function median(values: number[]): number | null {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

const mean = (values: number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0
const isRun = (sport: string) => sport === 'run'

/**
 * Pure habit extraction from the last ~90 days of activities. No I/O.
 * Sparse-data guard (same spirit as computeReadiness): below MIN_SESSIONS_FOR_HABITS sessions
 * or MIN_WEEKS_FOR_HABITS observed weeks, `reliable` is false and callers must say habits are
 * not known yet and lean on the existing plan.
 */
export function analyseHabits(activities: PatternActivity[], opts: PatternOptions): HabitPatterns {
  const windowDays = opts.windowDays ?? DEFAULT_WINDOW_DAYS
  const windowStart = addDays(opts.today, -(windowDays - 1))

  const sessions: {
    date: string
    weekday: number
    week: string
    tod: TimeOfDay
    sport: string
    distance: number | null
    duration: number | null
  }[] = []
  for (const a of activities) {
    const p = localParts(a.started_at, opts.tz)
    if (!p || p.date < windowStart || p.date > opts.today) continue
    sessions.push({
      date: p.date,
      weekday: weekdayIndex(p.date),
      week: mondayOf(p.date),
      tod: timeOfDayOf(p.hour),
      sport: String(a.sport_type),
      distance: a.distance_m && a.distance_m > 0 ? a.distance_m : null,
      duration: a.duration_s && a.duration_s > 0 ? a.duration_s : null,
    })
  }

  // Complete weeks: Monday on/after window start, ending on a Sunday before today's week.
  const firstMonday =
    mondayOf(windowStart) < windowStart ? addDays(mondayOf(windowStart), 7) : windowStart
  const lastMonday = addDays(mondayOf(opts.today), -7)
  const weeks: string[] = []
  for (let w = firstMonday; w <= lastMonday; w = addDays(w, 7)) weeks.push(w)
  const weekSet = new Set(weeks)
  const inWeeks = sessions.filter((s) => weekSet.has(s.week))

  const weekdayHistogram = [0, 0, 0, 0, 0, 0, 0]
  const timeOfDayHistogram = emptyTod()
  for (const s of sessions) {
    weekdayHistogram[s.weekday]++
    timeOfDayHistogram[s.tod]++
  }

  // Typical session per sport, and per sport and weekday.
  const typicalSessions: SessionTypical[] = []
  const bySport = new Map<string, typeof sessions>()
  for (const s of sessions) bySport.set(s.sport, [...(bySport.get(s.sport) ?? []), s])
  for (const [sport, list] of [...bySport].sort((a, b) => b[1].length - a[1].length)) {
    const make = (weekday: number | null, rows: typeof sessions): SessionTypical => ({
      sport,
      weekday,
      count: rows.length,
      medianDurationS: median(rows.flatMap((r) => (r.duration ? [r.duration] : []))),
      medianDistanceM: median(rows.flatMap((r) => (r.distance ? [r.distance] : []))),
    })
    typicalSessions.push(make(null, list))
    for (let d = 0; d < 7; d++) {
      const rows = list.filter((r) => r.weekday === d)
      if (rows.length >= 2) typicalSessions.push(make(d, rows))
    }
  }

  // Weekly volume and trend over complete weeks.
  const weeklyDistance = weeks.map((w) =>
    inWeeks.filter((s) => s.week === w).reduce((t, s) => t + (s.distance ?? 0), 0)
  )
  const weeklyDuration = weeks.map((w) =>
    inWeeks.filter((s) => s.week === w).reduce((t, s) => t + (s.duration ?? 0), 0)
  )
  let trend: 'up' | 'flat' | 'down' | null = null
  if (weeks.length >= MIN_WEEKS_FOR_HABITS) {
    const half = Math.floor(weeks.length / 2)
    const first = mean(weeklyDistance.slice(0, half))
    const second = mean(weeklyDistance.slice(weeks.length - half))
    if (first > 0) {
      const change = (second - first) / first
      trend = change > TREND_BAND ? 'up' : change < -TREND_BAND ? 'down' : 'flat'
    } else if (second > 0) {
      trend = 'up'
    }
  }

  const activeWeeks = weeks.filter((w) => inWeeks.some((s) => s.week === w)).length

  // Preferred long-run day: weekday of each week's longest run, needs a clear mode.
  let preferredLongRunDay: number | null = null
  const longDays: number[] = []
  for (const w of weeks) {
    const runs = inWeeks.filter((s) => s.week === w && isRun(s.sport) && s.distance)
    if (runs.length < 2) continue
    longDays.push(
      runs.reduce((best, r) => ((r.distance ?? 0) > (best.distance ?? 0) ? r : best)).weekday
    )
  }
  if (longDays.length >= 3) {
    const counts = new Array<number>(7).fill(0)
    for (const d of longDays) counts[d]++
    const top = Math.max(...counts)
    if (top / longDays.length >= 0.5 && counts.filter((c) => c === top).length === 1) {
      preferredLongRunDay = counts.indexOf(top)
    }
  }

  // Rest days: weekdays that rarely hold a session.
  const restDays: number[] = []
  if (weeks.length >= MIN_WEEKS_FOR_HABITS) {
    for (let d = 0; d < 7; d++) {
      const weeksWith = weeks.filter((w) =>
        inWeeks.some((s) => s.week === w && s.weekday === d)
      ).length
      if (weeksWith / weeks.length <= REST_DAY_MAX_SHARE) restDays.push(d)
    }
  }

  let reliable = true
  let reason: string | null = null
  if (sessions.length < MIN_SESSIONS_FOR_HABITS) {
    reliable = false
    reason = `Only ${sessions.length} sessions in the last ${windowDays} days (need ${MIN_SESSIONS_FOR_HABITS}).`
  } else if (weeks.length < MIN_WEEKS_FOR_HABITS || activeWeeks < MIN_WEEKS_FOR_HABITS) {
    reliable = false
    reason = `Fewer than ${MIN_WEEKS_FOR_HABITS} weeks of training history.`
  }

  return {
    reliable,
    reason,
    windowDays,
    sessionCount: sessions.length,
    weeksObserved: weeks.length,
    weekdayHistogram,
    timeOfDayHistogram,
    typicalSessions,
    weeklyVolume: {
      meanDistanceM: Math.round(mean(weeklyDistance)),
      meanDurationS: Math.round(mean(weeklyDuration)),
      trend: reliable ? trend : null,
    },
    consistency: {
      sessionsPerWeek: weeks.length ? +(inWeeks.length / weeks.length).toFixed(1) : 0,
      activeWeeksRatio: weeks.length ? +(activeWeeks / weeks.length).toFixed(2) : 0,
    },
    // Habits drawn from thin history would be noise: expose none of them.
    preferredLongRunDay: reliable ? preferredLongRunDay : null,
    restDays: reliable ? restDays : [],
  }
}
