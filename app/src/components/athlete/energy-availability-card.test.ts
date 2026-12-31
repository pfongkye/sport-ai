import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { fr } from '@/lib/i18n/dictionaries/fr'
import {
  computeEnergyAvailability,
  type EnergyAvailabilityResult,
} from '@/lib/athlete/energy-availability-service'
import { EnergyAvailabilityCard } from './energy-availability-card'

const text = (html: string) => html.replace(/<[^>]+>/g, '')
const render = (result: EnergyAvailabilityResult, locale: 'en' | 'fr') =>
  renderToStaticMarkup(createElement(EnergyAvailabilityCard, { result, locale }))

const food = (date: string, kcal: number) => ({ local_date: date, macros: { kcal }, items: null })
const compute = (over: Partial<Parameters<typeof computeEnergyAvailability>[0]> = {}) =>
  computeEnergyAvailability({
    endDate: '2026-03-08',
    days: 1,
    bodyFatPct: { value: 20, source: 'athlete_metric', date: '2026-01-01' },
    weightKg: { value: 60, source: 'profile' },
    foodLogs: [food('2026-03-08', 1900)],
    activities: [],
    ...over,
  })
// 60 kg x 8.3333 km = 500 kcal: (2400 - 500) / 48 = 39.6
const example = () =>
  compute({
    foodLogs: [food('2026-03-08', 2400)],
    activities: [
      {
        id: 'a',
        sport_type: 'run',
        localDate: '2026-03-08',
        duration_s: 3000,
        distance_m: 8333.3333,
        calories_kcal: null,
      },
    ],
  })

describe('EnergyAvailabilityCard', () => {
  it("shows the stand's example value, both reference points and the continuum sentence", () => {
    const out = text(render(example(), 'en'))
    expect(out).toContain('39.6 kcal/kg fat-free mass/day')
    expect(out).toContain('Estimate: Energy availability')
    expect(out).toContain('45 kcal/kg fat-free mass/day is associated with energy balance')
    expect(out).toContain('particularly below 30')
    expect(out).toContain('across a continuum of energy availability, not at a single threshold')
    expect(out).toContain('Food records tend to under-report intake')
    expect(out).toContain(en['athleteValues.recommendationNote'])
  })

  it('shows the same in French with decimal comma', () => {
    const out = text(render(example(), 'fr'))
    expect(out).toContain('39,6 kcal/kg de masse maigre/jour')
    expect(out).toContain('pas à un seuil unique')
    expect(out).toContain(fr['athleteValues.recommendationNote'])
  })

  it('has no clinician line at or above 30, and no verdict wording', () => {
    const out = text(render(example(), 'en'))
    expect(out).not.toMatch(/clinician/i)
    expect(out).not.toMatch(/adequate|insufficient|deficient|healthy|unhealthy|danger|fail|pass\b/i)
  })

  it('adds the clinician or dietitian line below 30', () => {
    const r = compute({ foodLogs: [food('2026-03-08', 1000)] }) // 20.8
    const en_ = text(render(r, 'en'))
    expect(en_).toContain('20.8 kcal/kg')
    expect(en_).toContain('This value is below 30. Talk to a clinician or a dietitian about it.')
    expect(text(render(r, 'fr'))).toContain('Parlez-en à un médecin ou à un diététicien')
  })

  it('judges the shown value: 29.96 shows as 30 and gets no line', () => {
    // (1438.0 - 0) / 48 = 29.958...
    const r = compute({ foodLogs: [food('2026-03-08', 1438)] })
    const out = text(render(r, 'en'))
    expect(out).toContain('30 kcal/kg')
    expect(out).not.toMatch(/clinician/i)
  })

  it('renders nothing when the result is unavailable (inputs missing or no consent)', () => {
    expect(render(compute({ bodyFatPct: null }), 'en')).toBe('')
    expect(render(compute({ foodLogs: [] }), 'en')).toBe('')
    const consent: EnergyAvailabilityResult = {
      status: 'unavailable',
      reason: 'consent',
      missing: ['body_fat'],
      window: { startDate: '2026-03-08', endDate: '2026-03-08', days: 1 },
    }
    expect(render(consent, 'en')).toBe('')
  })

  it('shows the window, the per-day list and the data-quality notes for several days', () => {
    const r = compute({
      days: 3,
      foodLogs: [
        food('2026-03-06', 2000),
        food('2026-03-08', 2400),
        { local_date: '2026-03-08', macros: null, items: null },
      ],
      activities: [
        {
          id: 'u',
          sport_type: 'gym',
          localDate: '2026-03-08',
          duration_s: 3600,
          distance_m: null,
          calories_kcal: null,
        },
      ],
    })
    const out = text(render(r, 'en'))
    expect(out).toContain('Average over 2 days with food logs, within 6 Mar 2026 to 8 Mar 2026.')
    expect(out).toContain('7 Mar 2026: no food logged')
    expect(out).toContain('Days without food logs are left out of the average: 1.')
    expect(out).toContain('Food logs without a calorie value are not counted: 1.')
    expect(out).toContain('exercise energy is a minimum: 1.')
  })

  it('has an English and a French string for every energyAvailability key', () => {
    const keys = Object.keys(en).filter((k) => k.startsWith('energyAvailability.'))
    expect(keys.length).toBeGreaterThan(10)
    for (const key of keys) expect(fr[key as keyof typeof fr]).toBeTruthy()
  })
})
