import { describe, it, expect } from 'vitest'
import { buildCoachSystemPrompt } from './coach'

describe('buildCoachSystemPrompt current time', () => {
  const base = { activeRace: null, profile: null, settings: null, readiness: null, today: '2026-12-07' }
  it('gives the model the date, weekday, local time and zone', () => {
    const p = buildCoachSystemPrompt({ ...base, now: { time: '09:30', timeZone: 'Europe/Paris' } })
    expect(p).toContain('Today: 2026-12-07 (monday), local time now 09:30, time zone Europe/Paris')
    expect(p).toContain('YYYY-MM-DDTHH:mm')
  })
})

describe('buildCoachSystemPrompt run analysis', () => {
  const base = { activeRace: null, profile: null, settings: null, readiness: null, today: '2026-12-07', now: { time: '09:30', timeZone: 'UTC' } }
  it('tells the coach to delegate run measurements and not retype the analyst tables', () => {
    const p = buildCoachSystemPrompt(base)
    expect(p).toContain('askRunAnalyst')
    expect(p).toContain('Write the question so it stands alone')
    expect(p).toContain('Never retype or reformat them')
    expect(p).toContain('The analyst does not see this conversation')
    expect(p).toContain('never write a table yourself')
    expect(p).toContain('call askRunAnalyst again and the app shows the table')
    expect(p).toContain('Never rank, filter or compare laps or segments yourself')
    expect(p).toContain('keep any pace condition the athlete gave')
    expect(p).toContain('Copy the activityIds, lap numbers and any pace condition')
    expect(p).toContain('means the same stretch of road (found by GPS)')
    expect(p).toContain('A run without recorded laps is never a reason to refuse a comparison')
    expect(p).toContain('is shown in lap order')
    expect(p).toContain('Write relative days (today, yesterday, last Sunday) as YYYY-MM-DD')
    expect(p).toContain('Never convert, add or recompute them yourself')
    expect(p).toContain('sorted from fastest to slowest')
  })
})

describe('buildCoachSystemPrompt feature toggle', () => {
  const base = { activeRace: null, profile: null, settings: null, readiness: null, today: '2026-12-07' }
  it('leaves out route and nutrition text by default (fail closed)', () => {
    const p = buildCoachSystemPrompt(base)
    expect(p).not.toMatch(/suggestRoute|askNutritionist|## Nutrition/)
    expect(p).toContain('askRunAnalyst')
    expect(p).toContain('## Training plans')
  })
  it('adds route text only with routes', () => {
    const p = buildCoachSystemPrompt({ ...base, features: { routes: true, nutrition: false } })
    expect(p).toContain('suggestRoute')
    expect(p).not.toContain('askNutritionist')
  })
  it('adds nutrition text only with nutrition', () => {
    const p = buildCoachSystemPrompt({ ...base, features: { routes: false, nutrition: true } })
    expect(p).toContain('askNutritionist')
    expect(p).not.toContain('suggestRoute')
  })
})
