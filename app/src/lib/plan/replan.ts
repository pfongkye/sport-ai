/**
 * Week replan service: gathers what the athlete is up against this week (form, habits, weather,
 * constraints, the sessions), asks a proposer (the habits agent) for changes and returns a PREVIEW.
 * Nothing is written by `previewReplan` except the optional check-in the athlete typed in the form.
 * `applyReplan` re-validates what the browser sends and goes through `adjustUpcomingSessions`.
 *
 * No AI configured, or an unusable answer: the deterministic `fallbackProposal` is used instead
 * (`source: 'fallback'`). Weather is indicative only (Open-Meteo) and never blocks a replan.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { computeReadiness } from '@/lib/ai/readiness'
import { loadRecentCheckins, upsertCheckin } from '@/lib/checkins/store'
import { parseCheckin } from '@/lib/checkins/parse'
import { analyseHabits, type HabitPatterns } from '@/lib/habits/patterns'
import {
  daySuitability,
  getWeatherForecast,
  getWeatherLocation,
  type DayForecast,
  type UnsuitableReason,
  type WeatherLocation,
} from '@/lib/weather'
import { makeT, type TFunction } from '@/lib/i18n/translate'
import { DEFAULT_LOCALE, isLocale, type Locale } from '@/lib/i18n/locales'
import { loadActivePlan, type ActivePlan } from './load-plan'
import { addDays, isIsoDate, mondayOf } from './dates'
import { computeFormScore, type FormScore } from './form'
import { adjustUpcomingSessions, type SessionAdjustment } from './adjust'
import { applyEditableUpcoming } from './session-guard'
import {
  fallbackProposal,
  isHardSession,
  validateProposal,
  type RejectedItem,
  type ReplanChange,
  type ReplanItem,
  type ReplanRulesContext,
  type ReplanSession,
  type ResolvedChange,
} from './replan-rules'

export interface ReplanInput {
  /** Monday of the week to replan, YYYY-MM-DD. */
  weekStart: string
  mood?: number | null
  energy?: number | null
  soreness?: number | null
  notes?: string | null
  timeZone?: string | null
}

export type ReplanErrorCode = 'NO_PLAN' | 'WEEK_INVALID' | 'CHECKIN_INVALID' | 'CHECKIN_FAILED'

export class ReplanError extends Error {
  constructor(
    readonly code: ReplanErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'ReplanError'
  }
}

export interface WeatherDayView {
  date: string
  tminC: number | null
  tmaxC: number | null
  precipMm: number
  precipProbPct: number | null
  windKph: number | null
  known: boolean
  runnable: boolean
  reasons: UnsuitableReason[]
}

export function weatherDayView(day: DayForecast): WeatherDayView {
  const s = daySuitability(day)
  return {
    date: day.date,
    tminC: day.tminC,
    tmaxC: day.tmaxC,
    precipMm: day.precipMm,
    precipProbPct: day.precipProbPct,
    windKph: day.windKph,
    known: s.known,
    runnable: s.runnable,
    reasons: s.reasons.map((r) => r.code),
  }
}

export interface SessionView {
  sport: string
  sessionType: string | null
  description: string | null
  distanceM: number | null
  durationS: number | null
  hrZone: number | null
}

export interface PreviewChange {
  sessionId: string
  change: ReplanChange
  fromDate: string
  toDate: string
  reason: string | null
  before: SessionView
  after: SessionView
  /** Indicative forecast of the day the session ends up on (null when unknown). */
  weather: WeatherDayView | null
}

export interface ReplanPreview {
  weekStart: string
  weekEnd: string
  /** First day still open to changes: today when the week has started, else the Monday. Earlier days are done. */
  fromDate: string
  source: 'ai' | 'fallback'
  summary: string
  form: { score: number; label: FormScore['label']; reasons: string[] }
  habits: { reliable: boolean; reason: string | null }
  weather: { available: boolean; indicative: true; location: string | null; days: WeatherDayView[] }
  changes: PreviewChange[]
  rejected: RejectedItem[]
}

/** Everything the rules, the agent prompt and the tools read. */
export interface ReplanContext {
  rules: ReplanRulesContext
  plan: ActivePlan
  tz: string
  today: string
  weekStart: string
  weekEnd: string
  /** `max(weekStart, today)`. Days before it are done: never shown to the agent, never changed. */
  fromDate: string
  /** Sessions of the days before `fromDate` (volume and last hard day), context only. */
  doneBefore: DoneSummary
  form: FormScore
  patterns: HabitPatterns
  forecast: DayForecast[] | null
  location: WeatherLocation | null
}

export interface DoneSummary {
  sessions: number
  distanceM: number
  durationS: number
  /** Latest hard session before `fromDate`, for the back-to-back rule. */
  lastHardDate: string | null
}

/** Aggregate of the week's days already behind us (not skipped sessions). Never lists them one by one. */
export function summariseDone(sessions: ReplanSession[], weekStart: string, fromDate: string) {
  const out: DoneSummary = { sessions: 0, distanceM: 0, durationS: 0, lastHardDate: null }
  for (const s of sessions) {
    if (s.scheduled_date < weekStart || s.scheduled_date >= fromDate || s.status === 'skipped')
      continue
    out.sessions++
    out.distanceM += s.target_distance_m ?? 0
    out.durationS += s.target_duration_s ?? 0
    if (isHardSession(s) && (!out.lastHardDate || s.scheduled_date > out.lastHardDate))
      out.lastHardDate = s.scheduled_date
  }
  return out
}

export interface ReplanProposal {
  summary: string | null
  items: ReplanItem[]
}

/** Asks the habits agent. Throws or returns nonsense on failure: the service then falls back. */
export type ReplanProposer = (
  ctx: ReplanContext,
  input: ReplanInput,
  locale: Locale
) => Promise<ReplanProposal>

export interface ReplanDeps {
  /** null = AI not configured: use the deterministic proposal. */
  propose: ReplanProposer | null
  locale?: string | null
  now?: Date
  cookieTz?: string | null
  /**
   * Rethrow a proposer failure instead of using the fallback. The scheduled weekly run sets it so a
   * failed model call counts as a failed attempt and is retried. Default false (interactive route).
   */
  failOnProposerError?: boolean
}

const HABIT_WINDOW_DAYS = 90

/** Athlete's recent activities as the pattern extraction reads them. */
export async function loadHabitPatterns(
  supabase: SupabaseClient<Database>,
  userId: string,
  tz: string,
  today: string
): Promise<HabitPatterns> {
  const since = new Date(
    Date.parse(`${today}T00:00:00Z`) - (HABIT_WINDOW_DAYS + 2) * 86_400_000
  ).toISOString()
  const { data } = await supabase
    .from('activities')
    .select('started_at, sport_type, distance_m, duration_s, avg_hr_bpm, rpe, training_load')
    .eq('user_id', userId)
    .gte('started_at', since)
    .order('started_at', { ascending: false })
    .limit(1000)
  return analyseHabits(data ?? [], { tz, today, windowDays: HABIT_WINDOW_DAYS })
}

/** Combined form (training load + latest check-in). */
export async function loadForm(
  supabase: SupabaseClient<Database>,
  userId: string,
  today: string
): Promise<FormScore> {
  const [readiness, checkins] = await Promise.all([
    computeReadiness(supabase, userId),
    loadRecentCheckins(supabase, userId, today, 3),
  ])
  return computeFormScore(readiness, checkins, today)
}

/** Indicative forecast for the athlete's location, or null (no location, or the provider failed). */
export async function loadWeather(
  supabase: SupabaseClient<Database>,
  userId: string,
  tz: string,
  from: string,
  to: string
): Promise<{ location: WeatherLocation | null; days: DayForecast[] | null }> {
  const location = await getWeatherLocation(supabase, userId).catch(() => null)
  if (!location) return { location: null, days: null }
  const days = await getWeatherForecast({ lat: location.lat, lng: location.lng, from, to, tz })
  return { location, days }
}

/** Validates the requested week against the plan. Monday only, not before this week, inside the plan. */
function checkWeek(weekStart: unknown, plan: ActivePlan, today: string): string {
  if (!isIsoDate(weekStart) || mondayOf(weekStart) !== weekStart) {
    throw new ReplanError('WEEK_INVALID', 'weekStart must be a Monday (YYYY-MM-DD).')
  }
  if (weekStart < mondayOf(today))
    throw new ReplanError('WEEK_INVALID', 'That week is already over.')
  if (weekStart > plan.plan.end_date || addDays(weekStart, 6) < plan.plan.start_date) {
    throw new ReplanError('WEEK_INVALID', 'That week is outside your plan.')
  }
  return weekStart
}

/** Loads plan, sessions and form. `full` also loads habits and weather (the preview needs them, apply does not). */
export async function buildReplanContext(
  supabase: SupabaseClient<Database>,
  userId: string,
  weekStartInput: unknown,
  opts: { now?: Date; cookieTz?: string | null; full: boolean; form?: FormScore }
): Promise<ReplanContext> {
  const plan = await loadActivePlan(supabase, userId, opts.now, opts.cookieTz)
  if (!plan) throw new ReplanError('NO_PLAN', 'No active plan.')
  const { today: todayLocal, timezone: tz } = plan
  const weekStart = checkWeek(weekStartInput, plan, todayLocal)
  const weekEnd = addDays(weekStart, 6)

  const sessions: ReplanSession[] = plan.sessions
    .filter(
      (s) => s.scheduled_date >= addDays(weekStart, -1) && s.scheduled_date <= addDays(weekEnd, 1)
    )
    .map((s) => ({
      id: s.id,
      scheduled_date: s.scheduled_date,
      sport_type: s.sport_type,
      session_type: s.session_type,
      description: s.description,
      target_distance_m: s.target_distance_m,
      target_duration_s: s.target_duration_s,
      target_hr_zone: s.target_hr_zone,
      status: s.status,
      completed_activity_id: s.completed_activity_id,
      ai_notes: s.ai_notes,
    }))

  const form = opts.form ?? (await loadForm(supabase, userId, todayLocal))
  const fromDate = weekStart > todayLocal ? weekStart : todayLocal
  const forecastFrom = fromDate
  const [patterns, weather] = opts.full
    ? await Promise.all([
        loadHabitPatterns(supabase, userId, tz, todayLocal),
        loadWeather(supabase, userId, tz, forecastFrom, weekEnd),
      ])
    : [emptyPatterns(), { location: null, days: null }]

  return {
    rules: {
      today: todayLocal,
      weekStart,
      unavailableWeekdays: plan.plan.constraints.unavailableWeekdays,
      sessions,
      planStart: plan.plan.start_date,
      planEnd: plan.plan.end_date,
      formLabel: form.label,
    },
    plan,
    tz,
    today: todayLocal,
    weekStart,
    weekEnd,
    fromDate,
    doneBefore: summariseDone(sessions, weekStart, fromDate),
    form,
    patterns,
    forecast: weather.days,
    location: weather.location,
  }
}

function emptyPatterns(): HabitPatterns {
  return analyseHabits([], { tz: 'UTC', today: '2000-01-03' })
}

const view = (s: ReplanSession): SessionView => ({
  sport: s.sport_type,
  sessionType: s.session_type,
  description: s.description,
  distanceM: s.target_distance_m,
  durationS: s.target_duration_s,
  hrZone: s.target_hr_zone,
})

function afterView(s: ReplanSession, c: ResolvedChange): SessionView {
  const v = view(s)
  if (c.change === 'shorten' && c.adjustment) {
    return {
      ...v,
      distanceM: c.adjustment.targetDistanceM ?? v.distanceM,
      durationS: c.adjustment.targetDurationS ?? v.durationS,
    }
  }
  if (c.change === 'swap_to_easy') return { ...v, sessionType: 'easy', hrZone: 2 }
  return v
}

const checkinFromInput = (input: ReplanInput) =>
  input.mood != null ||
  input.energy != null ||
  input.soreness != null ||
  (input.notes?.trim() ?? '') !== ''

function localeOf(l: string | null | undefined): Locale {
  return isLocale(l) ? l : DEFAULT_LOCALE
}

/**
 * The preview. Stores the check-in typed in the form (mood, energy, soreness, optional note) as today's
 * `daily_checkins` row, then proposes and validates. Never changes a session.
 */
export async function previewReplan(
  supabase: SupabaseClient<Database>,
  userId: string,
  input: ReplanInput,
  deps: ReplanDeps
): Promise<ReplanPreview> {
  const locale = localeOf(deps.locale)
  const t = makeT(locale)

  // Cheap checks first so a bad request fails before any write.
  const base = await buildReplanContext(supabase, userId, input.weekStart, {
    now: deps.now,
    cookieTz: deps.cookieTz ?? input.timeZone,
    full: false,
  })
  if (checkinFromInput(input)) {
    const parsed = parseCheckin(
      {
        mood: input.mood,
        energy: input.energy,
        soreness: input.soreness,
        notes: input.notes ?? null,
      },
      base.today
    )
    if (!parsed.ok) throw new ReplanError('CHECKIN_INVALID', parsed.key)
    const { error } = await upsertCheckin(supabase, userId, parsed.value)
    if (error) throw new ReplanError('CHECKIN_FAILED', error.message)
  }

  const ctx = await buildReplanContext(supabase, userId, input.weekStart, {
    now: deps.now,
    cookieTz: deps.cookieTz ?? input.timeZone,
    full: true,
  })

  let proposal: ReplanProposal | null = null
  if (deps.propose) {
    try {
      proposal = await deps.propose(ctx, input, locale)
    } catch (err) {
      if (deps.failOnProposerError) throw err
      console.error(
        '[plan/replan] proposer failed, using the deterministic fallback',
        err instanceof Error ? err.message : String(err)
      )
    }
  }
  const source: ReplanPreview['source'] = proposal ? 'ai' : 'fallback'
  const items = proposal
    ? proposal.items
    : fallbackProposal({ ctx: ctx.rules, forecast: ctx.forecast, t })
  const { accepted, rejected } = validateProposal(items, ctx.rules, t)

  return toPreview(ctx, accepted, rejected, source, proposal?.summary ?? null, t)
}

function toPreview(
  ctx: ReplanContext,
  accepted: ResolvedChange[],
  rejected: RejectedItem[],
  source: ReplanPreview['source'],
  aiSummary: string | null,
  t: TFunction
): ReplanPreview {
  const byId = new Map(ctx.rules.sessions.map((s) => [s.id, s]))
  const weatherByDate = new Map((ctx.forecast ?? []).map((d) => [d.date, weatherDayView(d)]))
  const changes: PreviewChange[] = accepted
    .map((c) => ({ c, s: byId.get(c.sessionId)! }))
    .sort((a, b) => (a.c.fromDate < b.c.fromDate ? -1 : 1))
    .map(({ c, s }) => ({
      sessionId: c.sessionId,
      change: c.change,
      fromDate: c.fromDate,
      toDate: c.toDate,
      reason: c.reason,
      before: view(s),
      after: afterView(s, c),
      weather: weatherByDate.get(c.toDate) ?? null,
    }))
  const summary =
    aiSummary?.trim().slice(0, 600) ||
    (changes.length
      ? t('replan.summary.fallback', { count: changes.length })
      : t('replan.summary.none'))
  return {
    weekStart: ctx.weekStart,
    weekEnd: ctx.weekEnd,
    fromDate: ctx.fromDate,
    source,
    summary,
    form: { score: ctx.form.score, label: ctx.form.label, reasons: ctx.form.reasons },
    habits: { reliable: ctx.patterns.reliable, reason: ctx.patterns.reason },
    weather: {
      available: ctx.forecast != null,
      indicative: true,
      location: ctx.location?.label ?? null,
      days: [...weatherByDate.values()],
    },
    changes,
    rejected,
  }
}

export interface ApplyOutcome {
  applied: { sessionId: string; change: ReplanChange; toDate: string }[]
  rejected: RejectedItem[]
}

/**
 * Applies the changes the athlete accepted. The list comes from the browser, so it is validated again
 * against the database (editable sessions only, unavailable days, volume, back-to-back hard days) and
 * edits go through `adjustUpcomingSessions`. `rest` skips the session with the same guarded update
 * (adjustUpcomingSessions cannot skip). Completed sessions are never touched.
 */
export async function applyReplan(
  supabase: SupabaseClient<Database>,
  userId: string,
  body: { weekStart: string; changes: ReplanItem[] },
  deps: { locale?: string | null; now?: Date; cookieTz?: string | null }
): Promise<ApplyOutcome> {
  const t = makeT(localeOf(deps.locale))
  const ctx = await buildReplanContext(supabase, userId, body.weekStart, {
    now: deps.now,
    cookieTz: deps.cookieTz,
    full: false,
  })
  const { accepted, rejected } = validateProposal(body.changes, ctx.rules, t, { capForm: false })

  const outcome: ApplyOutcome = { applied: [], rejected: [...rejected] }
  const edits = accepted.filter((c) => c.adjustment)
  const adjustments: SessionAdjustment[] = edits.map((c) => c.adjustment!)
  const result = adjustments.length
    ? await adjustUpcomingSessions(supabase, userId, adjustments, ctx.today)
    : { adjusted: [], rejected: [] }
  const done = new Set(result.adjusted.map((a) => a.sessionId))
  for (const r of result.rejected) outcome.rejected.push(r)

  for (const c of accepted) {
    if (c.adjustment) {
      if (done.has(c.sessionId))
        outcome.applied.push({ sessionId: c.sessionId, change: c.change, toDate: c.toDate })
      continue
    }
    if (c.change !== 'rest') continue
    const prior = ctx.rules.sessions.find((s) => s.id === c.sessionId)?.ai_notes
    const note = `Replanned: rest${c.reason ? ` (${c.reason.slice(0, 300)})` : ''}`
    const trace = prior ? `${prior} | ${note}` : note
    const { data } = await applyEditableUpcoming(
      supabase
        .from('planned_sessions')
        .update({ status: 'skipped', ai_notes: trace })
        .eq('id', c.sessionId)
        .eq('user_id', userId),
      ctx.today
    )
      .select('id')
      .maybeSingle()
    if (data) outcome.applied.push({ sessionId: c.sessionId, change: 'rest', toDate: c.toDate })
    else outcome.rejected.push({ sessionId: c.sessionId, reason: t('replan.reject.notEditable') })
  }
  return outcome
}
