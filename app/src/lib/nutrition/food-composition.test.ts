import { describe, it, expect, vi } from 'vitest'
import {
  FOODS,
  computeItemMacros,
  computeMealItems,
  lookupUsda,
  matchFood,
  normalizeFoodName,
  sanitizeLabel,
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

describe('French household foods', () => {
  it.each([
    ['cordon bleu', 'cordon_bleu'],
    ['Cordon bleu poulet', 'cordon_bleu'],
    ['pork sausage', 'pork_sausage'],
    ['saucisse', 'pork_sausage'],
    ['merguez', 'merguez'],
    ['fried egg noodles', 'fried_noodles'],
    ['egg noodles', 'egg_noodles_cooked'],
    ['nouilles sautées', 'fried_noodles'],
    ['crêpe', 'crepe'],
    ['crêpes', 'crepe'],
    ['nutella', 'nutella'],
    ['faux-filet', 'beef_lean'],
    ['frites', 'french_fries'],
    ['baguette', 'bread_white'],
    ['jambon', 'ham'],
    ['jambon blanc', 'ham'],
    ['fromage', 'cheese'],
    ['yaourt', 'yogurt_plain'],
    ['soda', 'cola'],
    ['coca zéro', 'diet_soda'],
    ['lardons', 'bacon'],
    ['gratin dauphinois', 'potato_gratin'],
    ['saucisson', 'dry_sausage'],
    ['camembert', 'camembert'],
    ['compote', 'apple_compote'],
  ])('matches %s', (name, id) => {
    expect(matchFood(name)?.id).toBe(id)
  })
  it('brings the 342 kcal "spaghetti, patates, cordon bleu" meal up to a realistic total', async () => {
    const items = await computeMealItems(
      [
        { name: 'spaghetti', grams: 200 },
        { name: 'potato', grams: 200 },
        { name: 'cordon bleu', grams: 150 },
      ],
      async () => null
    )
    expect(items.every((i) => i.matched)).toBe(true)
    // 316 + 174 + 345
    expect(sumMacros(items)).toMatchObject({ kcal: 835, unmatched: 0 })
  })
  it('has no alias shared by two foods (the first would silently win)', () => {
    const seen = new Map<string, string>()
    const key = (n: string) => n.split(' ').map((t) => (t.length > 3 && /[sx]$/.test(t) ? t.slice(0, -1) : t)).join(' ')
    for (const f of FOODS)
      for (const n of f.names) {
        const k = key(n)
        const owner = seen.get(k)
        if (k === 'raisin') continue // existing: French "raisin" (grape) vs English "raisins" (dried); grapes wins
        expect(owner === undefined || owner === f.id, `${n} is in ${owner} and ${f.id}`).toBe(true)
        seen.set(k, f.id)
      }
  })
  it('has plausible per 100 g values (energy close to 4P + 4C + 9F, macros fit in 100 g)', () => {
    expect(FOODS.length).toBeGreaterThanOrEqual(180)
    const alcohol = new Set(['beer', 'wine', 'champagne', 'spirits'])
    for (const { id, per100g: m } of FOODS) {
      expect(m.protein_g + m.carbs_g + m.fat_g, `${id} macros exceed 100 g`).toBeLessThanOrEqual(100.5)
      expect(m.fiber_g, `${id} fiber`).toBeLessThanOrEqual(m.carbs_g + 0.001 || 0)
      if (alcohol.has(id)) continue
      const atwater = 4 * m.protein_g + 4 * m.carbs_g + 9 * m.fat_g
      expect(Math.abs(m.kcal - atwater), `${id}: ${m.kcal} kcal vs ${atwater}`).toBeLessThanOrEqual(Math.max(30, 0.25 * m.kcal))
    }
  })
})

describe('sanitizeLabel and labels on items', () => {
  it('strips control and format characters, collapses spaces, caps at 80 and drops empties', () => {
    expect(sanitizeLabel('  riz\u0000\u0007  cuit\n ')).toBe('riz cuit')
    expect(sanitizeLabel('a\u202eb\u200bc')).toBe('a b c')
    expect(sanitizeLabel('é'.repeat(200))).toHaveLength(80)
    expect(sanitizeLabel('\u0000 ')).toBeUndefined()
    expect(sanitizeLabel(12)).toBeUndefined()
    expect(sanitizeLabel(undefined)).toBeUndefined()
  })
  it('carries the label but matches and computes on the name only', () => {
    const a = computeItemMacros({ name: 'cooked rice', grams: 100, label: 'dragon stew' })
    const b = computeItemMacros({ name: 'cooked rice', grams: 100 })
    expect(a.label).toBe('dragon stew')
    expect({ ...a, label: undefined }).toEqual({ ...b, label: undefined })
    expect(b.label).toBeUndefined()
    expect(computeItemMacros({ name: 'mystery', grams: 10, label: 'riz' })).toMatchObject({ label: 'riz', matched: false, macros: null })
  })
})
