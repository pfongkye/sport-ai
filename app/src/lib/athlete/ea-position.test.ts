import { describe, it, expect } from 'vitest'
import { eaPosition, showsClinicianLine } from './ea-position'

const r = (low: number, high = low) => ({ low, high })

describe('eaPosition', () => {
  it.each([
    [r(50), 'above_45'],
    [r(45), 'above_45'],
    [r(45, 60), 'above_45'],
    [r(39.6), 'between_30_45'],
    [r(30), 'between_30_45'],
    [r(30, 44.9), 'between_30_45'],
    [r(29.9), 'below_30'],
    [r(10, 29.9), 'below_30'],
    [r(35, 46), 'spans_45'],
    [r(30, 45), 'spans_45'],
    [r(25, 35), 'spans_30'],
    [r(29.9, 30), 'spans_30'],
    [r(25, 50), 'spans_both'],
    [r(29.9, 45), 'spans_both'],
  ])('%j is %s', (range, position) => {
    expect(eaPosition(range)).toBe(position)
  })

  it('compares at the precision shown: 29.96 shows as 30', () => {
    expect(eaPosition(r(29.96))).toBe('between_30_45')
    expect(eaPosition(r(44.96))).toBe('above_45')
  })

  it('a point value never spans a reference point', () => {
    for (let v = 0; v <= 80; v += 0.5) expect(eaPosition(r(v))).toMatch(/^(above_45|between_30_45|below_30)$/)
  })

  it('accepts the ends in either order', () => {
    expect(eaPosition({ low: 50, high: 20 })).toBe('spans_both')
  })

  it('names no verdict', () => {
    const all = ['above_45', 'between_30_45', 'below_30', 'spans_45', 'spans_30', 'spans_both']
    for (const a of all) expect(a).not.toMatch(/normal|adequate|low$|healthy|risk/)
  })
})

describe('showsClinicianLine', () => {
  it('uses the LOW end of the range, at the precision shown', () => {
    expect(showsClinicianLine(r(29.9, 40))).toBe(true)
    expect(showsClinicianLine(r(30, 40))).toBe(false)
    expect(showsClinicianLine(r(29.96, 40))).toBe(false)
    expect(showsClinicianLine(r(10))).toBe(true)
  })
})
