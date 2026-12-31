import { describe, it, expect } from 'vitest'
import { formatAmount, formatRange } from './format'

describe('formatRange', () => {
  it('uses an en dash and drops .0', () => {
    expect(formatRange({ min: 1.2, max: 2 }, 'en')).toBe('1.2–2')
    expect(formatRange({ min: 432, max: 720 }, 'en')).toBe('432–720')
  })
  it('uses a decimal comma in French', () => {
    expect(formatRange({ min: 1.2, max: 2 }, 'fr')).toBe('1,2–2')
    expect(formatAmount(0.9, 'fr')).toBe('0,9')
  })
  it('rounds to whole numbers on request', () => {
    expect(formatRange({ min: 86.4, max: 143.6 }, 'en', true)).toBe('86–144')
  })
})
