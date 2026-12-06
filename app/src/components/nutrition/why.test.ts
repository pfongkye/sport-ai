import { describe, it, expect } from 'vitest'
import { makeT } from '@/lib/i18n/translate'
import { whyLine } from '@/lib/nutrition/cards'
import { localizeWhy } from './why'

const parts = { dayType: 'long', slot: 'pre', likes: 3, liked: false, exploratory: true } as const
const card = { why: whyLine(parts), whyParts: parts }

describe('localizeWhy', () => {
  it('matches the English coach line in en', () => {
    expect(localizeWhy(makeT('en'), card)).toBe(card.why)
    expect(localizeWhy(makeT('en'), { ...card, whyParts: { ...parts, liked: true, exploratory: false } })).toBe(
      whyLine({ ...parts, liked: true, exploratory: false })
    )
  })
  it('renders French from the structured parts', () => {
    const fr = localizeWhy(makeT('fr'), card)
    expect(fr).toBe('Prépare la séance à venir, jour de sortie longue, aimée par 3 athlètes, une nouveauté à essayer')
    expect(localizeWhy(makeT('fr'), { ...card, whyParts: { ...parts, likes: 1, exploratory: false } })).toContain('aimée par 1 athlète')
  })
  it('falls back to the English line without parts', () => {
    expect(localizeWhy(makeT('fr'), { why: 'Plain text' })).toBe('Plain text')
  })
})
