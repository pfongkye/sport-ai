import { describe, it, expect, vi } from 'vitest'
import {
  FOODS,
  computeItemMacros,
  computeMealItems,
  lookupUsda,
  matchFood,
  normalizeFoodName,
  sumMacros,
} from './food-composition'

describe('matchFood', () => {
  it('matches English and French names, accents and plurals', () => {
    expect(matchFood('Chicken breast')?.id).toBe('chicken_breast')
    expect(matchFood('blanc de poulet')?.id).toBe('chicken_breast')
    expect(matchFood('Pâtes')?.id).toBe('pasta_cooked')
    expect(matchFood('œufs')?.id).toBe('egg')
    expect(matchFood('carrots')?.id).toBe('carrot')
    expect(matchFood("flocons d'avoine")?.id).toBe('oats')
  })
  it('ignores cooking words and articles', () => {
    expect(matchFood('a bowl of cooked rice')?.id).toBe('rice_cooked')
    expect(matchFood('Riz cuit')?.id).toBe('rice_cooked')
    expect(matchFood('grilled salmon')?.id).toBe('salmon')
  })
  it('does not guess: unknown or compound foods return null', () => {
    expect(matchFood('rice pudding')).toBeNull()
    expect(matchFood('mystery stew')).toBeNull()
    expect(matchFood('')).toBeNull()
  })
  it('has unique ids and normalized names', () => {
    expect(new Set(FOODS.map((f) => f.id)).size).toBe(FOODS.length)
    for (const f of FOODS) for (const n of f.names) expect(n).toBe(normalizeFoodName(n))
  })
})

describe('computeItemMacros', () => {
  it('scales per-100g values to the grams', () => {
    const i = computeItemMacros({ name: 'cooked rice', grams: 200, confidence: 0.8 })
    expect(i).toMatchObject({ food_id: 'rice_cooked', grams: 200, confidence: 0.8, matched: true })
    expect(i.macros).toEqual({ kcal: 260, protein_g: 5.4, carbs_g: 56, fat_g: 0.6, fiber_g: 0.8 })
  })
  it('flags unknown foods with null macros', () => {
    const i = computeItemMacros({ name: 'dragon stew', grams: 300 })
    expect(i).toMatchObject({ food_id: null, macros: null, matched: false, grams: 300, confidence: 1 })
  })
  it('ignores macros smuggled into the input', () => {
    const smuggled = { name: 'rice', grams: 100, macros: { kcal: 9999 }, kcal: 9999 } as never
    expect(computeItemMacros(smuggled).macros?.kcal).toBe(130)
    expect(computeItemMacros({ name: 'dragon stew', grams: 100, macros: { kcal: 5 } } as never).macros).toBeNull()
  })
  it('clamps bad grams and confidence', () => {
    expect(computeItemMacros({ name: 'rice', grams: -5 }).grams).toBe(0)
    expect(computeItemMacros({ name: 'rice', grams: 1e9 }).grams).toBe(5000)
    expect(computeItemMacros({ name: 'rice', grams: NaN as never }).macros?.kcal).toBe(0)
    expect(computeItemMacros({ name: 'rice', grams: 100, confidence: 7 }).confidence).toBe(1)
  })
})

describe('sumMacros', () => {
  it('sums known items and counts unknown ones without estimating them', () => {
    const items = [
      computeItemMacros({ name: 'rice', grams: 150 }),
      computeItemMacros({ name: 'chicken', grams: 120 }),
      computeItemMacros({ name: 'dragon stew', grams: 200 }),
    ]
    const t = sumMacros(items)
    expect(t.kcal).toBe(195 + 198)
    expect(t.protein_g).toBeCloseTo(4.1 + 37.2, 1)
    expect(t.unmatched).toBe(1)
    expect(sumMacros([])).toMatchObject({ kcal: 0, unmatched: 0 })
  })
})

describe('USDA fallback', () => {
  const hit = {
    foods: [
      {
        fdcId: 123,
        description: 'Quail eggs, raw',
        foodNutrients: [
          { nutrientId: 1008, value: 158 },
          { nutrientId: 1003, value: 13 },
          { nutrientId: 1005, value: 0.4 },
          { nutrientId: 1004, value: 11 },
        ],
      },
    ],
  }
  const ok = (body: unknown) => vi.fn(async () => ({ ok: true, json: async () => body }))

  it('returns null without a key and never calls fetch', async () => {
    const f = ok(hit)
    expect(await lookupUsda('quail egg', { apiKey: null, fetchFn: f })).toBeNull()
    expect(f).not.toHaveBeenCalled()
  })
  it('maps nutrients when the top hit contains every query word', async () => {
    const r = await lookupUsda('quail eggs', { apiKey: 'k', fetchFn: ok(hit) })
    expect(r).toEqual({ id: 'usda:123', per100g: { kcal: 158, protein_g: 13, carbs_g: 0.4, fat_g: 11, fiber_g: 0 } })
  })
  it('rejects loose hits, http errors and thrown errors', async () => {
    expect(await lookupUsda('ostrich steak', { apiKey: 'k', fetchFn: ok(hit) })).toBeNull()
    expect(await lookupUsda('quail', { apiKey: 'k', fetchFn: vi.fn(async () => ({ ok: false, json: async () => ({}) })) })).toBeNull()
    expect(await lookupUsda('quail', { apiKey: 'k', fetchFn: vi.fn(async () => { throw new Error('net') }) })).toBeNull()
  })
  it('computeMealItems bounds concurrent USDA lookups and looks each name up once', async () => {
    let active = 0
    let peak = 0
    const usda = vi.fn(async () => {
      active++
      peak = Math.max(peak, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return null
    })
    const names = Array.from({ length: 12 }, (_, i) => ({ name: `zzfood${i}`, grams: 10 }))
    const items = await computeMealItems([...names, { name: 'ZZFOOD0', grams: 5 }], usda)
    expect(items).toHaveLength(13)
    expect(usda).toHaveBeenCalledTimes(12)
    expect(peak).toBeLessThanOrEqual(4)
  })

  it('computeMealItems uses the table first, USDA second, else flags', async () => {
    const usda = vi.fn(async (n: string) => (n === 'quail egg' ? { id: 'usda:1', per100g: { kcal: 100, protein_g: 10, carbs_g: 0, fat_g: 5, fiber_g: 0 } } : null))
    const items = await computeMealItems(
      [{ name: 'rice', grams: 100 }, { name: 'quail egg', grams: 50 }, { name: 'dragon stew', grams: 50 }],
      usda
    )
    expect(items.map((i) => i.food_id)).toEqual(['rice_cooked', 'usda:1', null])
    expect(items[1].macros?.kcal).toBe(50)
    expect(usda).toHaveBeenCalledTimes(2)
  })
})
