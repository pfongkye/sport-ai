import { describe, it, expect } from 'vitest'
import { en } from './dictionaries/en'
import { fr } from './dictionaries/fr'
import { SUPPORTED_LOCALES } from './locales'
import { BANNED_PHRASES, findBannedPhrases } from './wording'

/** Later screens add their prefix here to get the same Req 9.1 check. */
const CHECKED_PREFIXES = [
  'athleteValues.',
  'athleteSettings.',
  'accountDelete.',
  'energyAvailability.',
  'nutrition.',
]

const dictionaries = { en, fr }

describe('findBannedPhrases', () => {
  it('finds each banned phrase, ignoring case and curly apostrophes', () => {
    expect(findBannedPhrases('You MUST eat more', 'en')).toEqual(['you must', 'must eat'])
    expect(findBannedPhrases('Your target is 2 L', 'en')).toEqual(['your target'])
    expect(findBannedPhrases('Vous devez boire', 'fr')).toEqual(['vous devez'])
    expect(findBannedPhrases('Ton objectif est de courir', 'fr')).toEqual(['ton objectif est'])
  })
  it('accepts the suggested wording', () => {
    expect(findBannedPhrases('Suggested typical range', 'en')).toEqual([])
    expect(findBannedPhrases('Plage habituelle suggérée', 'fr')).toEqual([])
  })
  it('lists every phrase of Req 9.1 in lowercase', () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const p of BANNED_PHRASES[locale]) expect(p).toBe(p.toLowerCase())
    }
    expect(BANNED_PHRASES.en).toEqual(['you must', 'your target', 'must eat', 'must drink'])
    expect(BANNED_PHRASES.fr).toEqual([
      'vous devez',
      'tu dois',
      'votre objectif est',
      'ton objectif est',
    ])
  })
})

describe('Req 9.1 wording in the dictionaries', () => {
  for (const locale of SUPPORTED_LOCALES) {
    it(`has no banned phrase in the ${locale} strings with a checked prefix`, () => {
      const entries = Object.entries(dictionaries[locale]).filter(([key]) =>
        CHECKED_PREFIXES.some((prefix) => key.startsWith(prefix))
      )
      expect(entries.length).toBeGreaterThan(0)
      const offenders = entries
        .map(([key, text]) => ({ key, found: findBannedPhrases(text, locale) }))
        .filter((e) => e.found.length > 0)
      expect(offenders).toEqual([])
    })
  }
})
