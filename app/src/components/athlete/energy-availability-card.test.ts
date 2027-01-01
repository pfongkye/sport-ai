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
        source: 'upload_fit',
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
          source: 'upload_fit',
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

describe('EnergyAvailabilityCard with Strava calories', () => {
  const ride = { sport_type: 'cycle', distance_m: 30000, duration_s: 3600 }
  const strava = (id: string, calories_kcal: number) => ({
    id,
    source: 'strava',
    localDate: '2026-03-08',
    calories_kcal,
    ...ride,
  })
  // 60 kg, 1 h at 30 km/h: total band above 860, active band below 504. Range 42.1 to 45.7 (spans 45).
  const withStrava = (over: Partial<Parameters<typeof computeEnergyAvailability>[0]> = {}) =>
    compute({
      foodLogs: [food('2026-03-08', 4100)],
      activities: [strava('t', 900), strava('a', 480), strava('u', 700)],
      deviceHistory: { days: 90, activities: [strava('t', 900), strava('a', 480), strava('u', 700)] },
      ...over,
    })

  it('shows a range, the position, the Strava note and the derivation summary', () => {
    const out = text(render(withStrava(), 'en'))
    expect(out).toMatch(/between \d+\.\d and \d+\.\d kcal\/kg fat-free mass\/day/)
    expect(out).toContain('The range includes values between 30 and 45 and values at or above 45')
    expect(out).toContain('Strava does not say whether its calories include resting energy, so this is shown as a range')
    expect(out).toContain(
      'Strava activities of the last 90 days. Calories that look like a total: 1. Active only: 1. Unclear: 1.'
    )
    // 2 activities told apart, below the 5 needed.
    expect(out).toContain('Not enough data yet: a pattern needs at least 5 activities')
    expect(out).not.toContain('no clear pattern yet')
    expect(out).toContain('It is not a diagnosis')
    expect(out).toContain('across a continuum of energy availability, not at a single threshold')
  })

  it('with enough data and no majority, says there is no clear pattern', () => {
    const history = [900, 900, 900, 480, 480, 480].map((k, i) => strava(`h${i}`, k))
    const out = text(render(withStrava({ deviceHistory: { days: 90, activities: history } }), 'en'))
    expect(out).toContain('Calories that look like a total: 3. Active only: 3. Unclear: 0.')
    expect(out).toContain('no clear pattern yet')
    expect(out).not.toContain('Not enough data yet')
  })

  it('with enough data and a majority, shows the summary', () => {
    const history = [900, 900, 900, 900, 900].map((k, i) => strava(`h${i}`, k))
    const out = text(render(withStrava({ deviceHistory: { days: 90, activities: history } }), 'en'))
    expect(out).toContain('Most of the Strava activities that could be told apart look like totals')
  })

  it('has the method in a closed disclosure with the Compendium, the tolerance and the limits', () => {
    const html = render(withStrava(), 'en')
    expect(html).toMatch(/<details[^>]*data-testid="energy-availability-source"/)
    expect(html).not.toMatch(/<details[^>]* open/)
    const out = text(html)
    expect(out).toContain('2024 Adult Compendium of Physical Activities')
    expect(out).toContain('widened by 30% each way')
    expect(out).toContain('at least 5 activities')
    expect(out).toContain('75%')
    expect(out).toContain('Strava activities of the last 90 days, with your current weight')
    expect(out).toContain('Fuller')
  })

  it('shows the French texts', () => {
    const out = text(render(withStrava(), 'fr'))
    expect(out).toMatch(/entre \d+,\d et \d+,\d kcal\/kg de masse maigre\/jour/)
    expect(out).toContain('Strava ne précise pas si ses calories incluent l’énergie de repos')
    expect(out).toContain('Activités Strava des 90 derniers jours. Calories qui ressemblent à un total : 1.')
    expect(out).toContain('Pas encore assez de données')
    expect(out).toContain('Comment les calories Strava ont été vérifiées')
  })

  it('shows no Strava text for FIT only, and a point value', () => {
    const r = compute({
      foodLogs: [food('2026-03-08', 2400)],
      activities: [{ ...strava('f', 900), source: 'upload_fit' }],
    })
    const out = text(render(r, 'en'))
    expect(out).not.toMatch(/Strava/)
    expect(out).not.toMatch(/between \d+\.\d and/)
    expect(out).toMatch(/\d+\.\d kcal\/kg fat-free mass\/day/)
    expect(render(r, 'en')).not.toContain('<details')
  })

  it('adds the clinician line for a range when the lower end is below 30', () => {
    const r = compute({
      foodLogs: [food('2026-03-08', 1500)],
      activities: [
        { ...strava('w', 1200), sport_type: 'other', duration_s: 86400, distance_m: null },
      ],
    })
    const out = text(render(r, 'en'))
    expect(out).toContain('The range includes values below 30 and values between 30 and 45')
    expect(out).toContain('The lower end of this range is below 30. Talk to a clinician or a dietitian about it.')
    expect(text(render(r, 'fr'))).toContain('La borne inférieure de cette plage est sous 30')
  })

  it('has no clinician line when the whole range is at or above 30', () => {
    expect(text(render(withStrava(), 'en'))).not.toMatch(/clinician/i)
  })

  it('uses none of the verdict words in the new strings', () => {
    const banned = /\b(normal|adequate|low|healthy|risk)\b/i
    const bannedFr = /\b(normal|normale|adéquat|adéquate|faible|sain|saine|risque)\b/i
    for (const [k, v] of Object.entries(en)) {
      if (k.startsWith('energyAvailability.') && !/^energyAvailability\.(referencePoints|continuum)$/.test(k))
        expect(v.replace(/\{low\}/g, ''), k).not.toMatch(banned)
    }
    for (const [k, v] of Object.entries(fr)) {
      if (k.startsWith('energyAvailability.') && !/^energyAvailability\.(referencePoints|continuum)$/.test(k))
        expect(v.replace(/\{low\}/g, ''), k).not.toMatch(bannedFr)
    }
  })

  it('renders each position sentence in both languages', () => {
    for (const p of ['above_45', 'between_30_45', 'below_30', 'spans_45', 'spans_30', 'spans_both']) {
      expect(en[`energyAvailability.position.${p}` as keyof typeof en]).toBeTruthy()
      expect(fr[`energyAvailability.position.${p}` as keyof typeof fr]).toBeTruthy()
    }
  })
})
