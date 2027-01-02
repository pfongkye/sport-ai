import { describe, expect, it } from 'vitest'
import {
  CYCLING_EXPOSURE_ENABLED,
  EXPOSURE_BY_SPORT,
  dayAfterPromptDue,
  exposureForActivity,
  type DoneSession,
} from './exposure'

describe('exposureForActivity (Req 4.11)', () => {
  it('run shades quadriceps, gastrocnemius and soleus', () => {
    expect(exposureForActivity('run')).toEqual(['quadriceps', 'gastrocnemius', 'soleus'])
  })

  it('cycling is off (Decision 8)', () => {
    expect(CYCLING_EXPOSURE_ENABLED).toBe(false)
    expect(exposureForActivity('cycle')).toEqual([])
  })

  it('football, gym, other and unknown types have no hint', () => {
    for (const s of [
      'football',
      'gym',
      'other',
      'swim',
      '',
      null,
      undefined,
      'constructor',
      '__proto__',
    ])
      expect(exposureForActivity(s)).toEqual([])
  })

  it('lists only the three muscles and only sport types of SportType', () => {
    const sportTypes = ['run', 'football', 'gym', 'cycle', 'other']
    expect(Object.keys(EXPOSURE_BY_SPORT).sort()).toEqual([...sportTypes].sort())
    const muscles = new Set(Object.values(EXPOSURE_BY_SPORT).flat())
    expect([...muscles].sort()).toEqual(['gastrocnemius', 'quadriceps', 'soleus'])
  })
})

describe('dayAfterPromptDue (Req 4.12)', () => {
  const D = '2026-03-10'
  const next = '2026-03-11'
  const run = (over: Partial<DoneSession> = {}): DoneSession => ({
    sport_type: 'run',
    session_type: 'Easy run',
    target_duration_s: 45 * 60,
    target_hr_zone: 2,
    status: 'completed',
    ...over,
  })
  const due = (sessions: DoneSession[], today = next) =>
    dayAfterPromptDue({ sessionsOnDayD: sessions, dayD: D, today })

  it('long run yesterday: due, with the run sub-areas', () => {
    expect(due([run({ session_type: 'Long run', target_duration_s: 90 * 60 })])).toEqual({
      due: true,
      subAreas: ['quadriceps', 'gastrocnemius', 'soleus'],
    })
  })

  it('a run of 75 minutes is long by duration alone', () => {
    expect(due([run({ session_type: 'Run', target_duration_s: 75 * 60 })]).due).toBe(true)
    expect(due([run({ session_type: 'Run', target_duration_s: 74 * 60 })]).due).toBe(false)
  })

  it('tempo, intervals and zone 4 qualify', () => {
    expect(due([run({ session_type: 'Tempo' })]).due).toBe(true)
    expect(due([run({ session_type: 'Intervals 6x800' })]).due).toBe(true)
    expect(due([run({ session_type: 'Run', target_hr_zone: 4 })]).due).toBe(true)
  })

  it('football qualifies as quality, with no sub-area', () => {
    expect(due([run({ sport_type: 'football', session_type: 'Match' })])).toEqual({
      due: true,
      subAreas: [],
    })
  })

  it('an easy run does not qualify', () => {
    expect(due([run()])).toEqual({ due: false, subAreas: [] })
  })

  it('gym never qualifies, even when long, hard-named or in zone 4', () => {
    expect(
      due([
        run({
          sport_type: 'gym',
          session_type: 'Tempo circuit',
          target_duration_s: 120 * 60,
          target_hr_zone: 5,
        }),
      ]).due
    ).toBe(false)
  })

  it('rest day and no sessions do not qualify', () => {
    expect(due([]).due).toBe(false)
    expect(dayAfterPromptDue({ sessionsOnDayD: null, dayD: D, today: next }).due).toBe(false)
    expect(due([run({ session_type: 'Rest' })]).due).toBe(false)
  })

  it('two easy sessions totalling 150 minutes qualify as a long day', () => {
    expect(
      due([
        run({ target_duration_s: 60 * 60 }),
        run({ sport_type: 'cycle', target_duration_s: 90 * 60 }),
      ]).due
    ).toBe(true)
    expect(
      due([
        run({ target_duration_s: 60 * 60 }),
        run({ sport_type: 'cycle', target_duration_s: 89 * 60 }),
      ]).due
    ).toBe(false)
  })

  it('skipped sessions do not count', () => {
    expect(
      due([run({ session_type: 'Long run', target_duration_s: 120 * 60, status: 'skipped' })]).due
    ).toBe(false)
  })

  it('is due on D + 1 only: not the same day, D + 2 or before D', () => {
    const long = [run({ session_type: 'Long run' })]
    expect(due(long, D).due).toBe(false)
    expect(due(long, '2026-03-12').due).toBe(false)
    expect(due(long, '2026-03-09').due).toBe(false)
    expect(due(long, next).due).toBe(true)
  })

  it('counts D + 1 across a month and a year end', () => {
    const long = [run({ session_type: 'Long run' })]
    expect(
      dayAfterPromptDue({ sessionsOnDayD: long, dayD: '2026-12-31', today: '2027-01-01' }).due
    ).toBe(true)
    expect(
      dayAfterPromptDue({ sessionsOnDayD: long, dayD: '2028-02-28', today: '2028-02-29' }).due
    ).toBe(true)
  })

  it('lists each sub-area once for a run and a long ride', () => {
    const out = due([run({ session_type: 'Long run' }), run({ session_type: 'Hill repeats' })])
    expect(out.subAreas).toEqual(['quadriceps', 'gastrocnemius', 'soleus'])
  })
})
