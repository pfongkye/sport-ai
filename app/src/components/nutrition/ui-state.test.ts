import { describe, expect, it, vi } from 'vitest'
import { optimisticLike, ringFraction, sumMacros, withLike } from './ui-state'
import { en } from '@/lib/i18n/dictionaries/en'
import { fr } from '@/lib/i18n/dictionaries/fr'
import { ALLERGENS, DAY_TYPES, DIETS, MEAL_SLOTS } from '@/lib/nutrition/types'

describe('withLike', () => {
  it('adds and removes without mutating the input', () => {
    const base = new Set(['a'])
    expect([...withLike(base, 'b', true)].sort()).toEqual(['a', 'b'])
    expect([...withLike(base, 'a', false)]).toEqual([])
    expect([...base]).toEqual(['a'])
  })
})

describe('optimisticLike', () => {
  it('applies immediately and keeps the change when the server accepts it', async () => {
    const apply = vi.fn()
    let resolve!: (v: boolean) => void
    const send = vi.fn(() => new Promise<boolean>((r) => (resolve = r)))
    const p = optimisticLike('r1', true, apply, send)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenLastCalledWith('r1', true)
    resolve(true)
    expect(await p).toBe(true)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('rolls back when the server rejects', async () => {
    const apply = vi.fn()
    expect(await optimisticLike('r1', true, apply, async () => false)).toBe(false)
    expect(apply.mock.calls).toEqual([
      ['r1', true],
      ['r1', false],
    ])
  })

  it('rolls back when the request throws', async () => {
    const apply = vi.fn()
    const ok = await optimisticLike('r1', false, apply, async () => {
      throw new Error('offline')
    })
    expect(ok).toBe(false)
    expect(apply.mock.calls).toEqual([
      ['r1', false],
      ['r1', true],
    ])
  })
})

describe('ringFraction', () => {
  it('clamps and guards bad input', () => {
    expect(ringFraction(50, 100)).toBe(0.5)
    expect(ringFraction(150, 100)).toBe(1)
    expect(ringFraction(-1, 100)).toBe(0)
    expect(ringFraction(10, 0)).toBe(0)
    expect(ringFraction(NaN, 10)).toBe(0)
  })
})

describe('sumMacros', () => {
  it('adds macros and skips empty slots', () => {
    const m = { kcal: 100, protein_g: 5, carbs_g: 20, fat_g: 2 }
    expect(sumMacros([m, null, m, undefined])).toEqual({ kcal: 200, protein_g: 10, carbs_g: 40, fat_g: 4 })
  })
})

describe('nutrition i18n keys', () => {
  const keys = [
    ...DAY_TYPES.flatMap((d) => [`nutrition.dayType.${d}`, `nutrition.dayTypeHelp.${d}`]),
    ...MEAL_SLOTS.map((s) => `nutrition.slot.${s}`),
    ...DIETS.map((d) => `nutrition.diet.${d}`),
    ...ALLERGENS.map((a) => `nutrition.allergen.${a}`),
  ]
  it('has every dynamic key in en and fr', () => {
    for (const k of keys) {
      expect(k in en, `en ${k}`).toBe(true)
      expect(k in fr, `fr ${k}`).toBe(true)
    }
  })
  it('has the same nutrition keys in en and fr', () => {
    const pick = (d: object) => Object.keys(d).filter((k) => k.startsWith('nutrition.')).sort()
    expect(pick(fr)).toEqual(pick(en))
  })
})
