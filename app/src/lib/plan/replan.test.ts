import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyReplan, previewReplan, ReplanError, type ReplanProposer } from './replan'
import { makeFakeSupabase } from './__fixtures__/fake-supabase'
import { clearWeatherCache, setWeatherProvider, type DayForecast } from '@/lib/weather'

// Wednesday 2026-10-14. No network, no model: the weather provider and the proposer are stubs.
const NOW = new Date('2026-10-14T09:00:00Z')
const WEEK = '2026-10-12'
const id = (n: number) => `${n}`.repeat(8) + '-1111-4111-8111-' + `${n}`.repeat(12)
const PAST = id(1)
const DONE = id(2)
const EASY = id(3)
const TEMPO = id(4)
const LONG = id(5)

const session = (sid: string, date: string, over: Record<string, unknown> = {}) => ({
  id: sid,
  plan_id: 'p',
  user_id: 'u1',
  scheduled_date: date,
  sport_type: 'run',
  session_type: 'easy',
  description: null,
  target_distance_m: 8000,
  target_duration_s: 2800,
  target_hr_zone: 2,
  status: 'pending',
  completed_activity_id: null,
  ai_notes: null,
  ...over,
})

function setup(extra: Record<string, Record<string, unknown>[]> = {}) {
  return makeFakeSupabase({
    tables: {
      training_plans: [
        {
          id: 'p',
          user_id: 'u1',
          title: 'Plan',
          goal: null,
          status: 'active',
          start_date: '2026-10-01',
          end_date: '2026-12-01',
          created_at: '2026-10-01T00:00:00Z',
          recap: null,
          constraints: { unavailableWeekdays: ['saturday'] },
        },
      ],
      planned_sessions: [
        session(PAST, '2026-10-12'),
        session(DONE, '2026-10-14', { status: 'completed', completed_activity_id: 'act-1' }),
        session(EASY, '2026-10-15'),
        session(TEMPO, '2026-10-16', {
          session_type: 'tempo',
          target_hr_zone: 4,
          target_distance_m: 10000,
        }),
        session(LONG, '2026-10-18', {
          session_type: 'long run',
          target_distance_m: 16000,
          target_duration_s: 6000,
        }),
      ],
      user_settings: [{ user_id: 'u1', timezone: 'UTC' }],
      profiles: [{ id: 'u1', home_lat: 48.86, home_lng: 2.35, home_label: 'Paris' }],
      ...extra,
    },
  })
}

const wetDay = (date: string): DayForecast => ({
  date,
  tminC: 9,
  tmaxC: 12,
  precipMm: 18,
  precipProbPct: 95,
  windKph: 20,
  weatherCode: 65,
  slots: { morning: null, midday: null, evening: null },
})
const dryDay = (date: string): DayForecast => ({
  ...wetDay(date),
  precipMm: 0,
  precipProbPct: 5,
  weatherCode: 1,
})

function stubWeather(wet: string[] = []) {
  const dates = ['2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18']
  const getDailyForecast = vi.fn(async () =>
    dates.map((d) => (wet.includes(d) ? wetDay(d) : dryDay(d)))
  )
  setWeatherProvider({ name: 'stub', getDailyForecast })
  return getDailyForecast
}

afterEach(() => {
  setWeatherProvider(null)
  clearWeatherCache()
})

describe('previewReplan on a week already started', () => {
  it('exposes fromDate = today (Wednesday), requests weather from today and gives the agent only remaining days', async () => {
    const getDailyForecast = stubWeather()
    const { client } = setup()
    let seen: { fromDate: string; ids: string[]; done: unknown } | null = null
    const propose: ReplanProposer = async (ctx) => {
      const { buildReplanPrompt } = await import('@/lib/ai/prompts/habits')
      const prompt = buildReplanPrompt(ctx, { weekStart: WEEK })
      seen = {
        fromDate: ctx.fromDate,
        ids: ['past', PAST].filter((x) => prompt.includes(x)),
        done: ctx.doneBefore,
      }
      return {
        summary: null,
        items: [
          { sessionId: PAST, change: 'move', newDate: '2026-10-17' },
          { sessionId: EASY, change: 'move', newDate: '2026-10-13' },
        ],
      }
    }
    const p = await previewReplan(client, 'u1', { weekStart: WEEK }, { propose, now: NOW })
    expect(p.fromDate).toBe('2026-10-14')
    expect(getDailyForecast).toHaveBeenCalledWith(
      expect.objectContaining({ from: '2026-10-14', to: '2026-10-18' })
    )
    expect(seen!.fromDate).toBe('2026-10-14')
    expect(seen!.ids).toEqual([])
    expect(seen!.done).toMatchObject({ sessions: 1, distanceM: 8000, lastHardDate: null })
    expect(p.changes.every((c) => c.fromDate >= '2026-10-14' && c.toDate >= '2026-10-14')).toBe(
      true
    )
    expect(p.rejected.map((r) => r.sessionId).sort()).toEqual([EASY, PAST].sort())
  })

  it('on the Monday fromDate is the Monday and nothing is done yet', async () => {
    stubWeather()
    const { client } = setup()
    const monday = new Date('2026-10-12T06:00:00Z')
    const p = await previewReplan(client, 'u1', { weekStart: WEEK }, { propose: null, now: monday })
    expect(p.fromDate).toBe('2026-10-12')
  })

  it('a future week starts on its Monday', async () => {
    stubWeather()
    const { client } = setup()
    const p = await previewReplan(
      client,
      'u1',
      { weekStart: '2026-10-19' },
      { propose: null, now: NOW }
    )
    expect(p.fromDate).toBe('2026-10-19')
  })
})

describe('previewReplan', () => {
  it('without AI uses the deterministic fallback, labels weather indicative and writes nothing to sessions', async () => {
    stubWeather(['2026-10-15'])
    const { client, tables } = setup()
    tables.planned_sessions.splice(1, 1) // free today (Wednesday) so there is a dry day to move to
    const before = JSON.stringify(tables.planned_sessions)
    const p = await previewReplan(client, 'u1', { weekStart: WEEK }, { propose: null, now: NOW })
    expect(p.source).toBe('fallback')
    expect(p.weather).toMatchObject({ available: true, indicative: true, location: 'Paris' })
    expect(p.changes).toHaveLength(1)
    expect(p.changes[0]).toMatchObject({
      sessionId: EASY,
      change: 'move',
      fromDate: '2026-10-15',
      toDate: '2026-10-14',
    })
    expect(p.changes[0].weather?.known).toBe(true)
    expect(JSON.stringify(tables.planned_sessions)).toBe(before)
    // No history: habits are reported as not reliable.
    expect(p.habits.reliable).toBe(false)
  })

  it('still previews when the weather is unavailable', async () => {
    setWeatherProvider({
      name: 'down',
      getDailyForecast: vi.fn(async () => Promise.reject(new Error('offline'))),
    })
    const { client } = setup()
    const p = await previewReplan(client, 'u1', { weekStart: WEEK }, { propose: null, now: NOW })
    expect(p.weather.available).toBe(false)
    expect(p.changes).toEqual([])
  })

  it('validates the model proposal and drops what breaks the rules', async () => {
    stubWeather()
    const { client } = setup()
    const propose: ReplanProposer = async () => ({
      summary: 'Lean week, forecast is indicative.',
      items: [
        { sessionId: TEMPO, change: 'swap_to_easy', reason: 'low energy' },
        { sessionId: PAST, change: 'rest' },
        { sessionId: DONE, change: 'shorten' },
        { sessionId: LONG, change: 'move', newDate: '2026-10-17', reason: 'x' },
      ],
    })
    const p = await previewReplan(client, 'u1', { weekStart: WEEK }, { propose, now: NOW })
    expect(p.source).toBe('ai')
    expect(p.summary).toContain('indicative')
    expect(p.changes.map((c) => c.sessionId)).toEqual([TEMPO])
    expect(p.rejected.map((r) => r.sessionId).sort()).toEqual([DONE, LONG, PAST].sort())
  })

  it('falls back when the proposer throws', async () => {
    stubWeather()
    const { client } = setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const propose: ReplanProposer = async () => {
      throw new Error('model down')
    }
    const p = await previewReplan(client, 'u1', { weekStart: WEEK }, { propose, now: NOW })
    expect(p.source).toBe('fallback')
  })

  it('rethrows the proposer failure when failOnProposerError is set (scheduled runs retry)', async () => {
    stubWeather()
    const { client } = setup()
    const propose: ReplanProposer = async () => {
      throw new Error('model down')
    }
    await expect(
      previewReplan(
        client,
        'u1',
        { weekStart: WEEK },
        { propose, now: NOW, failOnProposerError: true }
      )
    ).rejects.toThrow('model down')
  })

  it("stores mood, energy and soreness as today's check-in and lets a bad day cap intensity", async () => {
    stubWeather()
    const { client, tables } = setup()
    const p = await previewReplan(
      client,
      'u1',
      { weekStart: WEEK, mood: 1, energy: 1, soreness: 5, notes: 'slept badly' },
      { propose: null, now: NOW }
    )
    expect(tables.daily_checkins).toHaveLength(1)
    expect(tables.daily_checkins[0]).toMatchObject({
      user_id: 'u1',
      date: '2026-10-14',
      mood: 1,
      soreness: 5,
      notes: 'slept badly',
    })
    expect(p.form.label).not.toBe('Fresh')
    expect(p.changes.some((c) => c.change === 'swap_to_easy')).toBe(true)
  })

  it('rejects a partial check-in, a non-Monday and a past week, and no plan', async () => {
    const { client } = setup()
    await expect(
      previewReplan(client, 'u1', { weekStart: WEEK, mood: 3 }, { propose: null, now: NOW })
    ).rejects.toMatchObject({ code: 'CHECKIN_INVALID' })
    await expect(
      previewReplan(client, 'u1', { weekStart: '2026-10-13' }, { propose: null, now: NOW })
    ).rejects.toMatchObject({ code: 'WEEK_INVALID' })
    await expect(
      previewReplan(client, 'u1', { weekStart: '2026-10-05' }, { propose: null, now: NOW })
    ).rejects.toMatchObject({ code: 'WEEK_INVALID' })
    await expect(
      previewReplan(client, 'u2', { weekStart: WEEK }, { propose: null, now: NOW })
    ).rejects.toBeInstanceOf(ReplanError)
  })
})

describe('applyReplan', () => {
  it('applies edits through adjustUpcomingSessions and leaves completed and past sessions untouched', async () => {
    const { client, tables } = setup()
    const out = await applyReplan(
      client,
      'u1',
      {
        weekStart: WEEK,
        changes: [
          { sessionId: EASY, change: 'move', newDate: '2026-10-14', reason: 'rain' },
          { sessionId: TEMPO, change: 'swap_to_easy', reason: 'tired' },
          { sessionId: LONG, change: 'rest', reason: 'sore' },
          { sessionId: DONE, change: 'shorten' },
          { sessionId: PAST, change: 'move', newDate: '2026-10-15' },
        ],
      },
      { now: NOW }
    )
    const row = (sid: string) => tables.planned_sessions.find((r) => r.id === sid)!
    expect(out.applied.map((a) => a.sessionId).sort()).toEqual([EASY, LONG, TEMPO].sort())
    expect(out.rejected.map((r) => r.sessionId).sort()).toEqual([DONE, PAST].sort())
    expect(row(EASY)).toMatchObject({ scheduled_date: '2026-10-14' })
    expect(row(EASY).ai_notes).toBe('Adjusted by coach: rain')
    expect(row(TEMPO)).toMatchObject({ session_type: 'easy', target_hr_zone: 2 })
    expect(row(LONG)).toMatchObject({ status: 'skipped' })
    expect(row(DONE)).toMatchObject({
      status: 'completed',
      scheduled_date: '2026-10-14',
      target_distance_m: 8000,
    })
    expect(row(PAST)).toMatchObject({ scheduled_date: '2026-10-12', status: 'pending' })
  })

  it('re-validates what the browser sends: unavailable day, volume increase, back-to-back hard days', async () => {
    const { client, tables } = setup()
    const out = await applyReplan(
      client,
      'u1',
      {
        weekStart: WEEK,
        changes: [
          { sessionId: EASY, change: 'move', newDate: '2026-10-17' },
          { sessionId: LONG, change: 'shorten', targetDistanceM: 99000 },
          { sessionId: TEMPO, change: 'move', newDate: '2026-10-17' },
        ],
      },
      { now: NOW }
    )
    expect(out.applied).toEqual([])
    expect(out.rejected).toHaveLength(3)
    expect(tables.planned_sessions.find((r) => r.id === EASY)).toMatchObject({
      scheduled_date: '2026-10-15',
    })
  })
})
