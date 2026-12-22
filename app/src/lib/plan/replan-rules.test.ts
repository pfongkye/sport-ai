import { describe, it, expect } from 'vitest'
import {
  fallbackProposal,
  hardSessionCap,
  isHardSession,
  validateProposal,
  type ReplanRulesContext,
  type ReplanSession,
} from './replan-rules'
import { makeT } from '@/lib/i18n/translate'
import type { DayForecast } from '@/lib/weather/types'

// Wednesday. The week is Mon 2026-10-12 .. Sun 2026-10-18.
const TODAY = '2026-10-14'
const sess = (id: string, date: string, over: Partial<ReplanSession> = {}): ReplanSession => ({
  id,
  scheduled_date: date,
  sport_type: 'run',
  session_type: 'easy',
  description: null,
  target_distance_m: 8000,
  target_duration_s: 2800,
  target_hr_zone: 2,
  status: 'pending',
  completed_activity_id: null,
  ...over,
})

const PAST = sess('past', '2026-10-12')
const DONE = sess('done', '2026-10-14', { status: 'completed', completed_activity_id: 'act-1' })
const EASY = sess('easy', '2026-10-15')
const TEMPO = sess('tempo', '2026-10-16', {
  session_type: 'tempo',
  target_hr_zone: 4,
  target_distance_m: 10000,
})
const LONG = sess('long', '2026-10-18', {
  session_type: 'long run',
  target_distance_m: 16000,
  target_duration_s: 6000,
})

function ctx(over: Partial<ReplanRulesContext> = {}): ReplanRulesContext {
  return {
    today: TODAY,
    weekStart: '2026-10-12',
    unavailableWeekdays: ['saturday'],
    sessions: [PAST, DONE, EASY, TEMPO, LONG],
    planStart: '2026-10-01',
    planEnd: '2026-12-01',
    formLabel: 'Fresh',
    ...over,
  }
}

describe('isHardSession', () => {
  it('flags quality, long and zone 4+ sessions, not easy runs or gym', () => {
    expect(isHardSession(TEMPO)).toBe(true)
    expect(isHardSession(LONG)).toBe(true)
    expect(isHardSession(sess('z', '2026-10-15', { target_hr_zone: 5, session_type: 'run' }))).toBe(
      true
    )
    expect(isHardSession(EASY)).toBe(false)
    expect(
      isHardSession(sess('g', '2026-10-15', { sport_type: 'gym', session_type: 'tempo' }))
    ).toBe(false)
  })
})

describe('validateProposal', () => {
  it('rejects past and completed sessions', () => {
    const r = validateProposal(
      [
        { sessionId: 'past', change: 'move', newDate: '2026-10-15' },
        { sessionId: 'done', change: 'shorten' },
        { sessionId: 'nope', change: 'rest' },
      ],
      ctx()
    )
    expect(r.accepted).toEqual([])
    expect(r.rejected.map((x) => x.sessionId)).toEqual(['past', 'done', 'nope'])
  })

  it('rejects a move to a past day, outside the week and onto an unavailable weekday', () => {
    const r = validateProposal(
      [
        { sessionId: 'easy', change: 'move', newDate: '2026-10-13' },
        { sessionId: 'tempo', change: 'move', newDate: '2026-10-20' },
        { sessionId: 'long', change: 'move', newDate: '2026-10-17' }, // Saturday
      ],
      ctx()
    )
    expect(r.accepted).toEqual([])
    expect(r.rejected).toHaveLength(3)
    expect(r.rejected[2].reason).toMatch(/unavailable/i)
  })

  it('rejects a move that puts two hard days back to back, accepts a safe one', () => {
    const c = ctx({ unavailableWeekdays: [] })
    const bad = validateProposal([{ sessionId: 'tempo', change: 'move', newDate: '2026-10-17' }], c)
    expect(bad.accepted).toEqual([])
    expect(bad.rejected[0].reason).toMatch(/back to back/i)
    const good = validateProposal(
      [{ sessionId: 'tempo', change: 'move', newDate: '2026-10-15' }],
      c
    )
    expect(good.accepted).toHaveLength(1)
    expect(good.accepted[0].adjustment).toMatchObject({
      sessionId: 'tempo',
      scheduledDate: '2026-10-15',
    })
  })

  it('rejects proposals that raise the volume, accepts a real shortening', () => {
    const bigger = validateProposal(
      [
        { sessionId: 'easy', change: 'shorten', targetDistanceM: 12000 },
        { sessionId: 'tempo', change: 'shorten', targetDurationS: 99999 },
      ],
      ctx()
    )
    expect(bigger.accepted).toEqual([])
    expect(bigger.rejected).toHaveLength(2)
    const ok = validateProposal([{ sessionId: 'long', change: 'shorten' }], ctx())
    expect(ok.accepted[0].adjustment).toMatchObject({
      targetDistanceM: 12000,
      targetDurationS: 4500,
    })
  })

  it('accepts swap_to_easy and rest, refuses a second change on the same session', () => {
    const r = validateProposal(
      [
        { sessionId: 'tempo', change: 'swap_to_easy', reason: 'tired' },
        { sessionId: 'tempo', change: 'rest' },
        { sessionId: 'easy', change: 'rest' },
      ],
      ctx()
    )
    expect(r.accepted.map((a) => [a.sessionId, a.change])).toEqual([
      ['tempo', 'swap_to_easy'],
      ['easy', 'rest'],
    ])
    expect(r.accepted[0].adjustment).toMatchObject({ sessionType: 'easy', targetHrZone: 2 })
    expect(r.rejected).toHaveLength(1)
  })

  it('drops keep items and never touches a session on an unavailable day it did not move', () => {
    const r = validateProposal([{ sessionId: 'easy', change: 'keep' }], ctx())
    expect(r.accepted).toEqual([])
    expect(r.rejected).toEqual([])
  })

  it('caps hard sessions when form is low: Tired keeps one, Very Fatigued none', () => {
    const tired = validateProposal([], ctx({ formLabel: 'Tired' }))
    expect(tired.accepted.map((a) => [a.sessionId, a.change])).toEqual([['long', 'swap_to_easy']])
    const drained = validateProposal([], ctx({ formLabel: 'Very Fatigued' }))
    expect(drained.accepted.map((a) => a.sessionId).sort()).toEqual(['long', 'tempo'])
    expect(validateProposal([], ctx({ formLabel: 'Fresh' })).accepted).toEqual([])
    expect(hardSessionCap('Optimal')).toBe(Number.POSITIVE_INFINITY)
  })

  it('does not add the form cap when capForm is false (apply of a chosen subset)', () => {
    expect(
      validateProposal([], ctx({ formLabel: 'Very Fatigued' }), undefined, { capForm: false })
        .accepted
    ).toEqual([])
  })
})

const wet: DayForecast = {
  date: '2026-10-15',
  tminC: 9,
  tmaxC: 12,
  precipMm: 18,
  precipProbPct: 95,
  windKph: 20,
  weatherCode: 65,
  slots: { morning: null, midday: null, evening: null },
}
const dry = (date: string): DayForecast => ({
  ...wet,
  date,
  precipMm: 0,
  precipProbPct: 5,
  weatherCode: 1,
})

describe('fallbackProposal', () => {
  const t = makeT('en')
  const forecast = (...wetDates: string[]) =>
    ['2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18'].map((d) =>
      wetDates.includes(d) ? { ...wet, date: d } : dry(d)
    )
  const light = ctx({ sessions: [EASY, TEMPO] })

  it('moves an outdoor session off a washed-out day to the nearest runnable day', () => {
    const items = fallbackProposal({ ctx: light, forecast: forecast('2026-10-15'), t })
    expect(items).toEqual([
      expect.objectContaining({ sessionId: 'easy', change: 'move', newDate: '2026-10-14' }),
    ])
    expect(items[0].reason).toMatch(/indicative/i)
    expect(validateProposal(items, light, t).rejected).toEqual([])
  })

  it('skips taken days and the unavailable weekday', () => {
    const items = fallbackProposal({
      ctx: light,
      forecast: forecast('2026-10-14', '2026-10-15'),
      t,
    })
    expect(items[0]).toMatchObject({ sessionId: 'easy', newDate: '2026-10-18' })
  })

  it('leaves a session alone when no day is both free and fit', () => {
    const all = forecast('2026-10-14', '2026-10-15', '2026-10-18')
    expect(fallbackProposal({ ctx: light, forecast: all, t })).toEqual([])
  })

  it('proposes nothing without a forecast', () => {
    expect(fallbackProposal({ ctx: ctx(), forecast: null, t })).toEqual([])
  })
})

describe('days already done', () => {
  it('refuses to change or move onto a past day', () => {
    const r = validateProposal(
      [
        { sessionId: 'past', change: 'swap_to_easy' },
        { sessionId: 'easy', change: 'move', newDate: '2026-10-13' },
      ],
      ctx()
    )
    expect(r.accepted).toEqual([])
    expect(r.rejected).toHaveLength(2)
  })

  it('still counts done sessions in the week volume cap', () => {
    // Past and done sessions are in the baseline: moving keeps the total, so it passes.
    const ok = validateProposal(
      [{ sessionId: 'easy', change: 'move', newDate: '2026-10-14' }],
      ctx()
    )
    expect(ok.accepted).toHaveLength(1)
    // A done session cannot be shortened to free volume.
    const bad = validateProposal([{ sessionId: 'done', change: 'shorten' }], ctx())
    expect(bad.accepted).toEqual([])
  })

  it('fallback never proposes a move onto a past day', () => {
    const wet = (date: string): DayForecast => ({
      date,
      tminC: 9,
      tmaxC: 12,
      precipMm: 20,
      precipProbPct: 95,
      windKph: 10,
      weatherCode: 65,
      slots: { morning: null, midday: null, evening: null },
    })
    const dry = { ...wet('2026-10-12'), precipMm: 0, precipProbPct: 0, weatherCode: 1 }
    const forecast = [
      dry,
      { ...dry, date: '2026-10-13' },
      wet('2026-10-14'),
      wet('2026-10-15'),
      { ...dry, date: '2026-10-16' },
    ]
    const items = fallbackProposal({ ctx: ctx(), forecast, t: makeT('en') })
    for (const i of items) expect(i.newDate! >= TODAY).toBe(true)
  })
})
