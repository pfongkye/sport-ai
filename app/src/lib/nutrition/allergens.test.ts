import { describe, it, expect } from 'vitest'
import { deriveAllergens, resolveAllergens } from './allergens'
import { createRecipe } from './recipes'
import { makeNutritionFake } from './__fixtures__'

const ing = (...names: string[]) => names.map((name) => ({ name, quantity: 1, unit: null }))

describe('deriveAllergens', () => {
  it('finds allergens from ingredient names, in English and French', () => {
    expect(deriveAllergens(ing('Greek yogurt', 'rolled oats', 'almond butter'))).toEqual(['gluten', 'dairy', 'nuts'])
    expect(deriveAllergens(ing('saumon', 'lait'))).toEqual(['dairy', 'fish'])
    expect(deriveAllergens(ing('banana', 'rice'))).toEqual([])
  })
})

describe('resolveAllergens', () => {
  it('derives when omitted', () => {
    expect(resolveAllergens(undefined, ing('egg', 'spinach'))).toEqual({ ok: true, allergens: ['egg'] })
  })
  it('rejects when omitted and nothing can be derived', () => {
    expect(resolveAllergens(undefined, ing('banana'))).toMatchObject({ ok: false })
  })
  it('accepts an explicit empty list for an allergen-free recipe', () => {
    expect(resolveAllergens([], ing('banana'))).toEqual({ ok: true, allergens: [] })
  })
  it('merges declared tags with derived ones so a recipe is never under-tagged', () => {
    expect(resolveAllergens(['soy'], ing('peanut butter', 'bread'))).toEqual({
      ok: true,
      allergens: ['gluten', 'peanut', 'soy'],
    })
    expect(resolveAllergens([], ing('shrimp'))).toEqual({ ok: true, allergens: ['shellfish'] })
  })
  it('rejects unknown or malformed tags', () => {
    expect(resolveAllergens(['lactose'], ing('rice'))).toMatchObject({ ok: false })
    expect(resolveAllergens('dairy', ing('rice'))).toMatchObject({ ok: false })
  })
})

describe('createRecipe', () => {
  const base = {
    title: 'Tuna rice bowl',
    ingredients: [{ name: 'tuna', quantity: 100, unit: 'g' }, { name: 'rice', quantity: 1, unit: 'cup' }],
    steps: ['Cook rice', 'Add tuna'],
    macros: { kcal: 500, protein_g: 35, carbs_g: 60, fat_g: 10 },
    meal_slot: 'main',
  }
  it('stores a private recipe owned by the user with derived allergens', async () => {
    const { client, tables } = makeNutritionFake()
    const res = await createRecipe(client, 'u1', base, 'ai')
    expect(res.ok).toBe(true)
    const row = tables.recipes.at(-1)!
    expect(row).toMatchObject({ owner_id: 'u1', source: 'ai', visibility: 'private', allergens: ['fish'] })
  })
  it('stores the author language as base_locale (default en, bad values ignored)', async () => {
    const { client, tables } = makeNutritionFake()
    await createRecipe(client, 'u1', base, 'user', 'fr')
    expect(tables.recipes.at(-1)).toMatchObject({ base_locale: 'fr' })
    await createRecipe(client, 'u1', base, 'user')
    expect(tables.recipes.at(-1)).toMatchObject({ base_locale: 'en' })
    await createRecipe(client, 'u1', base, 'user', "x'; --")
    expect(tables.recipes.at(-1)).toMatchObject({ base_locale: 'en' })
  })
  it('rejects a recipe whose allergens cannot be determined', async () => {
    const { client, tables } = makeNutritionFake()
    const before = tables.recipes.length
    const res = await createRecipe(
      client,
      'u1',
      { ...base, ingredients: [{ name: 'banana', quantity: 1, unit: null }] },
      'user'
    )
    expect(res).toMatchObject({ ok: false })
    expect(tables.recipes).toHaveLength(before)
  })
  it('rejects invalid input', async () => {
    const { client } = makeNutritionFake()
    expect(await createRecipe(client, 'u1', { title: '' }, 'user')).toMatchObject({ ok: false })
  })
})
