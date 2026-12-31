import { describe, it, expect } from 'vitest'
import { duringExerciseCarbs } from './during-exercise'

const band = (m: number) => duringExerciseCarbs(m)!.band

describe('duringExerciseCarbs (ACSM/AND/DC 2016, Table 2)', () => {
  it('gives none under 45 minutes', () => {
    expect(band(1)).toBe('none')
    expect(band(44)).toBe('none')
    expect(duringExerciseCarbs(44)!.gramsPerHour).toBeNull()
  })
  it('gives a mouth rinse from 45 to 75 minutes inclusive', () => {
    expect(band(45)).toBe('mouth_rinse')
    expect(band(60)).toBe('mouth_rinse')
    expect(band(75)).toBe('mouth_rinse')
    expect(duringExerciseCarbs(75)!.gramsPerHour).toBeNull()
  })
  it('gives 30-60 g/h from 76 to 150 minutes', () => {
    expect(band(76)).toBe('moderate')
    expect(band(150)).toBe('moderate')
    expect(duringExerciseCarbs(76)!.gramsPerHour).toEqual({ min: 30, max: 60 })
    expect(duringExerciseCarbs(150)!.multipleTransportable).toBe(false)
  })
  it('gives up to 90 g/h with multiple transportable carbohydrates above 150 minutes', () => {
    for (const m of [151, 180, 300]) {
      const r = duringExerciseCarbs(m)!
      expect(r.band).toBe('high')
      expect(r.gramsPerHour).toEqual({ min: null, max: 90 })
      expect(r.multipleTransportable).toBe(true)
    }
  })
  it('names the source on every band', () => {
    for (const m of [30, 60, 100, 200]) expect(duringExerciseCarbs(m)!.source).toMatch(/Thomas, Erdman, Burke/)
  })
  it('returns null for a missing or non-positive duration', () => {
    for (const m of [null, undefined, 0, -5, NaN]) expect(duringExerciseCarbs(m)).toBeNull()
  })
})
