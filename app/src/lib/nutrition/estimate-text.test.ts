import { describe, it, expect } from 'vitest'
import { makeT } from '@/lib/i18n/translate'
import { estimatedWeightFromPopulation } from '@/lib/athlete/population-weight'
import { estimateBodyText, estimateWeightText } from './estimate-text'

const e = (o: Partial<Parameters<typeof estimatedWeightFromPopulation>[0]>) =>
  estimatedWeightFromPopulation({ gender: 'male', heightCm: 175, ageYears: 35, dataset: 'esteban_2015', ...o })!

describe('estimate text', () => {
  it('French, ESTEBAN man', () => {
    expect(estimateBodyText(e({}), makeT('fr'), 'fr')).toBe(
      '79,6 kg : la moyenne des adultes en France de votre taille, hommes de 18 à 74 ans (ESTEBAN 2015). Ce n’est pas votre poids. Les sportifs sont souvent plus légers : ces grammes peuvent être trop élevés. Ajoutez votre poids pour des grammes adaptés.'
    )
  })
  it('English, NHANES woman 30-39', () => {
    expect(estimateBodyText(e({ gender: 'female', heightCm: 165, dataset: 'nhanes_2021_2023' }), makeT('en'), 'en')).toBe(
      '83 kg: the average for adults in the United States of your height, women aged 30–39 (NHANES 2021–2023). It is not your weight. Athletes are often lighter, so these grams can be too high. Add your weight for grams that fit you.'
    )
  })
  it('gender not given: a range and both averages; open age group', () => {
    const est = e({ gender: 'unspecified', dataset: 'nhanes_2021_2023', ageYears: 85, heightCm: 170 })
    expect(estimateWeightText(est, makeT('en'), 'en')).toBe('80.1–80.3 kg') // 27.7 and 27.8 x 1.70^2
    expect(estimateBodyText(est, makeT('en'), 'en')).toContain('aged 80 and older, from the women’s to the men’s average')
    expect(estimateBodyText(est, makeT('fr'), 'fr')).toContain('de 80 ans et plus, de la moyenne des femmes à celle des hommes')
  })
  it('never says "your weight" about the estimate', () => {
    for (const l of ['en', 'fr'] as const) {
      const txt = estimateBodyText(e({}), makeT(l), l)
      expect(txt).not.toMatch(/^your weight|^votre poids/i)
      expect(txt).toMatch(/not your weight|pas votre poids/)
    }
  })
})
