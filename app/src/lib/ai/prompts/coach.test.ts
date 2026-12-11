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
