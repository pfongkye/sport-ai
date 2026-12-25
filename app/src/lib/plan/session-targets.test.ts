import { describe, it, expect } from 'vitest'
import { distanceAtPace, durationAtPace, kmText, parseHms, parseKm, paceFromTargets, splitHms } from './session-targets'

describe('pace and scaling', () => {
  it('pace is seconds per km, null when a target is missing', () => {
    expect(paceFromTargets(14000, 4603)).toBe(329) // 5:29 /km
    expect(paceFromTargets(10000, 3000)).toBe(300)
    expect(paceFromTargets(null, 3000)).toBeNull()
    expect(paceFromTargets(10000, null)).toBeNull()
    expect(paceFromTargets(0, 3000)).toBeNull()
  })
  it('a new distance gives the time at the same pace', () => {
    expect(durationAtPace(10000, 300)).toBe(3000)
    expect(durationAtPace(12500, 300)).toBe(3750)
    expect(durationAtPace(14000, 329)).toBe(4606)
  })
  it('a new time gives the distance at the same pace, to 10 m', () => {
    expect(distanceAtPace(3000, 300)).toBe(10000)
    expect(distanceAtPace(3600, 300)).toBe(12000)
    expect(distanceAtPace(4000, 329) % 10).toBe(0)
  })
  it('never returns zero', () => {
    expect(durationAtPace(1, 1)).toBe(1)
    expect(distanceAtPace(1, 600)).toBe(10)
  })
  it('round trip stays within 1% of the start', () => {
    const pace = 329
    const d = distanceAtPace(durationAtPace(14000, pace), pace)
    expect(Math.abs(d - 14000)).toBeLessThan(140)
  })
})

describe('parseKm', () => {
  it.each([
    ['14', 14000],
    ['14.5', 14500],
    ['14,5', 14500],
    [' 5.25 ', 5250],
    ['0.5', 500],
    ['250', 250000],
  ])('%s -> %s m', (text, metres) => expect(parseKm(text)).toEqual({ value: metres }))
  it('blank means no target', () => expect(parseKm('  ')).toEqual({ value: null }))
  it.each(['0', '-3', 'abc', '1e3', '14.5555', '250.001', '1 000', '12km'])('refuses %s', (text) =>
    expect(parseKm(text)).toEqual({ error: true })
  )
})

describe('hms', () => {
  it('splits and joins', () => {
    expect(splitHms(4603)).toEqual({ h: '1', m: '16', s: '43' })
    expect(splitHms(2700)).toEqual({ h: '', m: '45', s: '0' })
    expect(splitHms(null)).toEqual({ h: '', m: '', s: '' })
    expect(parseHms({ h: '1', m: '16', s: '43' })).toEqual({ value: 4603 })
    expect(parseHms({ h: '', m: '45', s: '' })).toEqual({ value: 2700 })
    expect(parseHms({ h: '', m: '', s: '' })).toEqual({ value: null })
  })
  it('round trips', () => {
    for (const s of [1, 59, 60, 3599, 3600, 4603, 86399]) expect(parseHms(splitHms(s))).toEqual({ value: s })
  })
  it.each([
    { h: '', m: '60', s: '' },
    { h: '', m: '', s: '60' },
    { h: '24', m: '', s: '' },
    { h: 'x', m: '', s: '' },
    { h: '', m: '-1', s: '' },
    { h: '0', m: '0', s: '0' },
    { h: '', m: '1.5', s: '' },
  ])('refuses %j', (v) => expect(parseHms(v)).toEqual({ error: true }))
})

describe('kmText', () => {
  it('drops trailing zeros', () => {
    expect(kmText(14000)).toBe('14')
    expect(kmText(14500)).toBe('14.5')
    expect(kmText(5250)).toBe('5.25')
    expect(kmText(333)).toBe('0.33')
  })
})
