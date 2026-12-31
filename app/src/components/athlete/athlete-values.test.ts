import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, it, expect } from 'vitest'
import type { AthleteMetricSource } from '@/types/database'
import { en } from '@/lib/i18n/dictionaries/en'
import { fr } from '@/lib/i18n/dictionaries/fr'
import { RecommendationNote } from './recommendation-note'
import { ValueSourceLabel, type ValueSource } from './value-source-label'

const text = (html: string) => html.replace(/<[^>]+>/g, '')
const label = (value: ValueSource, locale: 'en' | 'fr') =>
  text(renderToStaticMarkup(createElement(ValueSourceLabel, { value, locale })))

describe('RecommendationNote', () => {
  it('renders the Req 9.2 sentence in English', () => {
    expect(text(renderToStaticMarkup(createElement(RecommendationNote, { locale: 'en' })))).toBe(
      'General recommendation from published guidelines. It does not replace advice from a registered dietitian, doctor or coach.'
    )
  })
  it('renders the sentence in French', () => {
    expect(text(renderToStaticMarkup(createElement(RecommendationNote, { locale: 'fr' })))).toBe(
      'Recommandation générale issue de recommandations publiées. Elle ne remplace pas l’avis d’un diététicien, d’un médecin ou d’un coach.'
    )
  })
  it('is a plain paragraph and keeps a caller class', () => {
    const html = renderToStaticMarkup(
      createElement(RecommendationNote, { locale: 'en', className: 'mt-2' })
    )
    expect(html.startsWith('<p ')).toBe(true)
    expect(html).toContain('mt-2')
  })
})

describe('ValueSourceLabel', () => {
  const sources: Array<[AthleteMetricSource, string, string]> = [
    ['athlete_entered', 'Entered by you', 'Saisi par vous'],
    ['medical_test', 'Medical test', 'Test médical'],
    ['activity_observed', 'From your activities', 'Depuis vos activités'],
    ['formula', 'Formula', 'Formule'],
  ]

  it.each(sources)('shows the %s source with its date in English', (source, enLabel) => {
    expect(label({ kind: 'athlete_entered', source, date: '2025-03-04' }, 'en')).toBe(
      `${enLabel} on 4 Mar 2025`
    )
  })
  it.each(sources)('shows the %s source with its date in French', (source, _en, frLabel) => {
    expect(label({ kind: 'athlete_entered', source, date: '2025-03-04' }, 'fr')).toBe(
      `${frLabel} le 4 mars 2025`
    )
  })
  it('shows the estimate with the formula name', () => {
    const estimate = { kind: 'estimate', formula: 'Tanaka 2001' } as const
    expect(label(estimate, 'en')).toBe('Estimate: Tanaka 2001')
    expect(label(estimate, 'fr')).toBe('Estimation : Tanaka 2001')
  })
  it('shows the translated formula name when an id is present', () => {
    const estimate = {
      kind: 'estimate',
      formula: 'Tanaka 2001: 208 − 0.7 × age',
      formulaId: 'tanaka_max_hr',
    } as const
    expect(label(estimate, 'en')).toBe('Estimate: Tanaka 2001: 208 − 0.7 × age')
    expect(label(estimate, 'fr')).toBe('Estimation : Tanaka 2001 : 208 − 0,7 × âge')
  })
  it('accepts a full formula result', () => {
    const result = {
      kind: 'estimate' as const,
      formula: 'Tanaka 2001',
      inputs: { age: 40 },
      source: 'Tanaka 2001',
    }
    expect(label(result, 'en')).toBe('Estimate: Tanaka 2001')
  })
  it('never calls a stored value an estimate', () => {
    for (const locale of ['en', 'fr'] as const) {
      for (const [source] of sources) {
        const out = label({ kind: 'athlete_entered', source, date: '2025-03-04' }, locale)
        expect(out).not.toMatch(/estimat/i)
      }
    }
  })
  it('keeps a date-only value on its day', () => {
    expect(
      label({ kind: 'athlete_entered', source: 'medical_test', date: '2025-01-01' }, 'en')
    ).toContain('1 Jan 2025')
    expect(
      label({ kind: 'athlete_entered', source: 'medical_test', date: '2025-12-31T23:30:00Z' }, 'en')
    ).toContain('31 Dec 2025')
  })
  it('does not accept an athlete value without a source or an estimate with one (types)', () => {
    // @ts-expect-error a stored value needs a source and a date
    const missing: ValueSource = { kind: 'athlete_entered' }
    // @ts-expect-error an unknown kind is rejected
    const unknown: ValueSource = { kind: 'measured', formula: 'x' }
    // @ts-expect-error an unknown formula id is rejected
    const badId: ValueSource = { kind: 'estimate', formula: 'x', formulaId: 'nope' }
    expect([missing, unknown, badId]).toHaveLength(3)
  })
  it('has a French string for every English one', () => {
    for (const key of Object.keys(en).filter((k) => k.startsWith('athleteValues.'))) {
      expect(fr[key as keyof typeof fr]).toBeTruthy()
    }
  })
})
