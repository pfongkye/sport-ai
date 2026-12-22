/**
 * Pure rules of the week replan: what a proposal may change, the validator that enforces it and the
 * deterministic fallback used when no AI is configured (or its answer is unusable). No I/O here.
 *
 * The model only PROPOSES. Everything that reaches the athlete or the database went through
 * `validateProposal`, which never trusts the proposal: past, completed, skipped and unavailable-day
 * sessions are refused, a week can never hold more volume than the plan, two hard days never touch,
 * and a low form caps how many hard sessions remain.
 */
import { addDays, weekdayIndex, WEEKDAY_NAMES } from './dates'
import { isEditableUpcoming } from './session-guard'
import type { SessionAdjustment } from './adjust'
import type { TFunction } from '@/lib/i18n/translate'
import type { DayForecast } from '@/lib/weather/types'
import { daySuitability } from '@/lib/weather/suitability'
import type { FormLabel } from './form'

export const CHANGES = ['keep', 'move', 'shorten', 'swap_to_easy', 'rest'] as const
export type ReplanChange = (typeof CHANGES)[number]

/** One proposed change (from the model, the fallback or the apply request). Loose on purpose, validated below. */
export interface ReplanItem {
  sessionId: string
  change: ReplanChange
  /** Target day for `move`. Ignored by the other changes (they keep the session's day). */
  newDate?: string | null
  /** `shorten` only: smaller targets than the plan's. Default is 75% of the current ones. */
  targetDistanceM?: number | null
  targetDurationS?: number | null
  reason?: string | null
}

export interface ReplanSession {
  id: string
  scheduled_date: string
  sport_type: string
  session_type: string | null
  description: string | null
  target_distance_m: number | null
  target_duration_s: number | null
  target_hr_zone: number | null
  status: string
  completed_activity_id: string | null
  ai_notes?: string | null
}

export interface ReplanRulesContext {
  /** The athlete's local date. */
  today: string
  /** Monday of the week being replanned. */
  weekStart: string
  /** Lowercase weekday names the athlete cannot train on. */
  unavailableWeekdays: readonly string[]
  /** Every session of the week plus the day before and after (for the back-to-back rule), any status. */
  sessions: ReplanSession[]
  /** Inclusive plan range: sessions never leave it. */
  planStart: string
  planEnd: string
  formLabel: FormLabel
}

export type ResolvedChange = {
  sessionId: string
  change: ReplanChange
  fromDate: string
  toDate: string
  reason: string | null
  /** The edit to hand to `adjustUpcomingSessions`. Null for `rest` (see `applyReplan`) and `keep`. */
  adjustment: SessionAdjustment | null
}

export interface RejectedItem {
  sessionId: string
  reason: string
}

export interface ValidationResult {
  accepted: ResolvedChange[]
  rejected: RejectedItem[]
}

const HARD_TYPE =
  /interval|tempo|threshold|fartlek|hill|speed|vo2|repeat|long|race|fractionn|côte|seuil/i

/** A hard day: a quality or long session (by type) or a target in heart-rate zone 4 or 5. */
export function isHardSession(
  s: Pick<ReplanSession, 'session_type' | 'target_hr_zone' | 'sport_type'>
): boolean {
  if (s.sport_type === 'gym') return false
  return (s.target_hr_zone ?? 0) >= 4 || HARD_TYPE.test(s.session_type ?? '')
}

const OUTDOOR_SPORTS = new Set(['run', 'cycle', 'football'])
export const isOutdoor = (s: Pick<ReplanSession, 'sport_type'>) => OUTDOOR_SPORTS.has(s.sport_type)

const SHORTEN_FACTOR = 0.75
const weekdayName = (iso: string) => WEEKDAY_NAMES[weekdayIndex(iso)]

/** Highest number of hard sessions the athlete should keep in the replanned window for a given form. */
export function hardSessionCap(label: FormLabel): number {
  return label === 'Very Fatigued' ? 0 : label === 'Tired' ? 1 : Number.POSITIVE_INFINITY
}

/** A missing target counts as 0 in volume sums. */
const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

type Plan = Map<
  string,
  { date: string; hard: boolean; distance: number; duration: number; skipped: boolean }
>

function snapshot(sessions: ReplanSession[]): Plan {
  const m: Plan = new Map()
  for (const s of sessions) {
    m.set(s.id, {
      date: s.scheduled_date,
      hard: isHardSession(s),
      distance: n(s.target_distance_m),
      duration: n(s.target_duration_s),
      skipped: s.status === 'skipped',
    })
  }
  return m
}

function hardDays(plan: Plan, ignore?: string): Set<string> {
  const days = new Set<string>()
  for (const [id, s] of plan) if (id !== ignore && s.hard && !s.skipped) days.add(s.date)
  return days
}

const touchesHard = (days: Set<string>, date: string) =>
  days.has(addDays(date, -1)) || days.has(addDays(date, 1))

/**
 * Stateful validator: items are judged in order, each against the plan as already changed by the items
 * accepted before it. `weekEnd` is `weekStart + 6`.
 */
export function createValidator(ctx: ReplanRulesContext, t?: TFunction) {
  const weekEnd = addDays(ctx.weekStart, 6)
  const byId = new Map(ctx.sessions.map((s) => [s.id, s]))
  const state = snapshot(ctx.sessions)
  const original = [...state.entries()].filter(([id]) => inWeek(byId.get(id)!.scheduled_date))
  const seen = new Set<string>()
  const msg = (key: Parameters<TFunction>[0], fallback: string) => (t ? t(key) : fallback)

  function inWeek(date: string) {
    return date >= ctx.weekStart && date <= weekEnd
  }
  const weekVolume = () => {
    let distance = 0
    let duration = 0
    for (const [, s] of state) {
      if (!inWeek(s.date) || s.skipped) continue
      distance += s.distance
      duration += s.duration
    }
    return { distance, duration }
  }
  const baseline = original.reduce(
    (a, [, s]) =>
      s.skipped ? a : { distance: a.distance + s.distance, duration: a.duration + s.duration },
    { distance: 0, duration: 0 }
  )

  /** Reason the item is refused, or the resolved change (state is updated only on success). */
  function check(item: ReplanItem): ResolvedChange | string {
    const session = byId.get(item.sessionId)
    if (!session || !inWeek(session.scheduled_date))
      return msg('replan.reject.notInWeek', 'Not a session of this week.')
    if (seen.has(item.sessionId)) return msg('replan.reject.duplicate', 'Already changed once.')
    if (!isEditableUpcoming(session, ctx.today)) {
      return msg(
        'replan.reject.notEditable',
        'Past, completed or skipped sessions cannot be changed.'
      )
    }
    const cur = state.get(item.sessionId)!
    const reason =
      typeof item.reason === 'string' && item.reason.trim()
        ? item.reason.trim().slice(0, 300)
        : null
    const base = { sessionId: item.sessionId, fromDate: session.scheduled_date, reason }

    if (item.change === 'keep') {
      return { ...base, change: 'keep', toDate: session.scheduled_date, adjustment: null }
    }

    if (item.change === 'move') {
      const to = item.newDate
      if (typeof to !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        return msg('replan.reject.badDate', 'The new date is not valid.')
      }
      if (to === session.scheduled_date) {
        return { ...base, change: 'keep', toDate: to, adjustment: null }
      }
      if (to < ctx.today) return msg('replan.reject.past', 'Sessions cannot move to a past day.')
      if (!inWeek(to) || to < ctx.planStart || to > ctx.planEnd) {
        return msg('replan.reject.outsideWeek', 'The new day is outside this week of the plan.')
      }
      if (ctx.unavailableWeekdays.includes(weekdayName(to))) {
        return msg('replan.reject.unavailable', 'You marked that weekday as unavailable.')
      }
      if (cur.hard) {
        const others = hardDays(state, item.sessionId)
        if (others.has(to) || touchesHard(others, to)) {
          return msg('replan.reject.backToBack', 'That would put two hard days back to back.')
        }
      }
      return {
        ...base,
        change: 'move',
        toDate: to,
        adjustment: { sessionId: item.sessionId, scheduledDate: to, reason },
      }
    }

    if (item.change === 'shorten') {
      const distance = session.target_distance_m
      const duration = session.target_duration_s
      const wantD = Number.isFinite(item.targetDistanceM) ? (item.targetDistanceM as number) : null
      const wantT = Number.isFinite(item.targetDurationS) ? (item.targetDurationS as number) : null
      const newDistance = distance ? Math.round(wantD ?? distance * SHORTEN_FACTOR) : null
      const newDuration = duration ? Math.round(wantT ?? duration * SHORTEN_FACTOR) : null
      if (newDistance == null && newDuration == null) {
        return msg('replan.reject.noTarget', 'This session has no distance or duration to shorten.')
      }
      if (
        (newDistance != null && (newDistance <= 0 || newDistance >= distance!)) ||
        (newDuration != null && (newDuration <= 0 || newDuration >= duration!))
      ) {
        return msg('replan.reject.notShorter', 'A shortened session must be shorter than the plan.')
      }
      return {
        ...base,
        change: 'shorten',
        toDate: session.scheduled_date,
        adjustment: {
          sessionId: item.sessionId,
          targetDistanceM: newDistance,
          targetDurationS: newDuration,
          reason,
        },
      }
    }

    if (item.change === 'swap_to_easy') {
      return {
        ...base,
        change: 'swap_to_easy',
        toDate: session.scheduled_date,
        adjustment: { sessionId: item.sessionId, sessionType: 'easy', targetHrZone: 2, reason },
      }
    }

    if (item.change === 'rest') {
      return { ...base, change: 'rest', toDate: session.scheduled_date, adjustment: null }
    }
    return msg('replan.reject.badChange', 'Unknown change.')
  }

  function commit(r: ResolvedChange) {
    seen.add(r.sessionId)
    const s = state.get(r.sessionId)!
    if (r.change === 'move') s.date = r.toDate
    if (r.change === 'shorten' && r.adjustment) {
      s.distance = r.adjustment.targetDistanceM ?? s.distance
      s.duration = r.adjustment.targetDurationS ?? s.duration
    }
    if (r.change === 'swap_to_easy') s.hard = false
    if (r.change === 'rest') s.skipped = true
  }

  /** Judge one item. Volume above the plan's is refused here, after the change is applied tentatively. */
  function judge(
    item: ReplanItem
  ): { ok: true; change: ResolvedChange } | { ok: false; reason: string } {
    const r = check(item)
    if (typeof r === 'string') return { ok: false, reason: r }
    const before = structuredClone([...state.entries()])
    commit(r)
    const v = weekVolume()
    if (v.distance > baseline.distance + 1 || v.duration > baseline.duration + 1) {
      state.clear()
      for (const [k, val] of before) state.set(k, val)
      seen.delete(r.sessionId)
      return {
        ok: false,
        reason: msg('replan.reject.volume', 'The week would hold more volume than the plan.'),
      }
    }
    return { ok: true, change: r }
  }

  return { judge }
}

/**
 * Validate a whole proposal. Accepted items keep the proposal's order. `keep` items are dropped (nothing to
 * show or apply). After the model's items, the hard-session cap for a low form is enforced in code: surplus
 * hard sessions (the latest ones first) are turned into easy ones.
 */
export function validateProposal(
  items: ReplanItem[],
  ctx: ReplanRulesContext,
  t?: TFunction,
  opts: { capForm?: boolean } = {}
): ValidationResult {
  const v = createValidator(ctx, t)
  const accepted: ResolvedChange[] = []
  const rejected: RejectedItem[] = []
  for (const item of items.slice(0, 30)) {
    const r = v.judge(item)
    if (!r.ok) rejected.push({ sessionId: String(item?.sessionId), reason: r.reason })
    else if (r.change.change !== 'keep') accepted.push(r.change)
  }
  return {
    accepted: opts.capForm === false ? accepted : enforceFormCap(accepted, ctx, t),
    rejected,
  }
}

/**
 * Low form caps intensity: with form Tired at most one hard session stays, with Very Fatigued none. Sessions that
 * are still hard after the proposal (and editable) beyond the cap become `swap_to_easy`, the latest day first.
 */
export function enforceFormCap(
  accepted: ResolvedChange[],
  ctx: ReplanRulesContext,
  t?: TFunction
): ResolvedChange[] {
  const cap = hardSessionCap(ctx.formLabel)
  if (!Number.isFinite(cap)) return accepted
  const weekEnd = addDays(ctx.weekStart, 6)
  const changed = new Map(accepted.map((c) => [c.sessionId, c]))
  const still = ctx.sessions
    .filter(
      (s) =>
        isEditableUpcoming(s, ctx.today) &&
        s.scheduled_date >= ctx.weekStart &&
        s.scheduled_date <= weekEnd
    )
    .filter((s) => {
      const c = changed.get(s.id)
      return isHardSession(s) && !(c && (c.change === 'swap_to_easy' || c.change === 'rest'))
    })
    .map((s) => ({ s, date: changed.get(s.id)?.toDate ?? s.scheduled_date }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
  const reason = t ? t('replan.reason.lowForm') : 'Form is low: intensity is capped this week.'
  const out = [...accepted]
  for (const { s } of still.slice(cap)) {
    const existing = changed.get(s.id)
    const next: ResolvedChange = {
      sessionId: s.id,
      change: 'swap_to_easy',
      fromDate: s.scheduled_date,
      toDate: existing?.toDate ?? s.scheduled_date,
      reason,
      adjustment: {
        sessionId: s.id,
        scheduledDate: existing?.change === 'move' ? existing.toDate : null,
        sessionType: 'easy',
        targetHrZone: 2,
        reason,
      },
    }
    const i = out.findIndex((c) => c.sessionId === s.id)
    if (i >= 0) out[i] = next
    else out.push(next)
  }
  return out
}

export interface FallbackInput {
  ctx: ReplanRulesContext
  forecast: DayForecast[] | null
  t: TFunction
}

/**
 * Deterministic proposal: move outdoor sessions off washed-out days (nearest runnable allowed day, hard
 * sessions never end up next to another hard day). Form is handled by `validateProposal` (hard cap).
 * Without a forecast nothing is moved: the plan stays as it is.
 */
export function fallbackProposal({ ctx, forecast, t }: FallbackInput): ReplanItem[] {
  if (!forecast?.length) return []
  const day = new Map(forecast.map((d) => [d.date, d]))
  const weekEnd = addDays(ctx.weekStart, 6)
  const candidates = ctx.sessions
    .filter(
      (s) =>
        isEditableUpcoming(s, ctx.today) &&
        s.scheduled_date >= ctx.weekStart &&
        s.scheduled_date <= weekEnd
    )
    .filter(isOutdoor)
  const v = createValidator(ctx, t)
  const taken = new Set(
    ctx.sessions.filter((s) => s.status !== 'skipped').map((s) => s.scheduled_date)
  )
  const items: ReplanItem[] = []
  for (const s of candidates) {
    const suit = daySuitability(day.get(s.scheduled_date))
    if (!suit.known || suit.runnable) continue
    const options: string[] = []
    for (let d = ctx.weekStart; d <= weekEnd; d = addDays(d, 1)) {
      if (d === s.scheduled_date || d < ctx.today || taken.has(d)) continue
      const f = day.get(d)
      const ok = daySuitability(f)
      if (ctx.unavailableWeekdays.includes(weekdayName(d)) || !ok.known || !ok.runnable) continue
      options.push(d)
    }
    const dist = (d: string) =>
      Math.abs(new Date(d).getTime() - new Date(s.scheduled_date).getTime())
    options.sort((a, b) => dist(a) - dist(b) || (a < b ? 1 : -1))
    for (const to of options) {
      const item: ReplanItem = {
        sessionId: s.id,
        change: 'move',
        newDate: to,
        reason: t('replan.reason.weather', {
          reasons: suit.reasons.map((r) => t(`replan.weather.${r.code}`)).join(', '),
        }),
      }
      const r = v.judge(item)
      if (r.ok) {
        items.push(item)
        taken.delete(s.scheduled_date)
        taken.add(to)
        break
      }
    }
  }
  return items
}
