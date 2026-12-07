import { describe, it, expect } from 'vitest'
import { makeNutritionFake } from './__fixtures__'
import { SEED_RECIPES } from './seed-recipes'
import { SEED_TRANSLATIONS_FR } from './seed-recipes-fr'
import { applyTranslation, localizeRecipes, translationOutputSchema } from './translations'

const recipe = SEED_RECIPES[0]
const fr = { ...SEED_TRANSLATIONS_FR[0], source: 'seed', recipe_id: SEED_TRANSLATIONS_FR[0].recipeId }

describe('translationOutputSchema', () => {
  const ok = {
    title: 'Crêpes',
    description: 'Légères',
    ingredients: recipe.ingredients.map((i) => ({ name: `${i.name} fr`, unit: i.unit })),
    steps: recipe.steps.map((s) => `${s} fr`),
  }
  it('accepts a translation with the same counts', () => {
    expect(translationOutputSchema(recipe).safeParse(ok).success).toBe(true)
  })
  it('rejects a different ingredient count', () => {
    expect(translationOutputSchema(recipe).safeParse({ ...ok, ingredients: ok.ingredients.slice(1) }).success).toBe(false)
  })
  it('rejects a different step count', () => {
    expect(translationOutputSchema(recipe).safeParse({ ...ok, steps: [...ok.steps, 'extra'] }).success).toBe(false)
  })
  it('rejects empty strings', () => {
    expect(translationOutputSchema(recipe).safeParse({ ...ok, title: ' ' }).success).toBe(false)
    expect(translationOutputSchema(recipe).safeParse({ ...ok, steps: ['', ...ok.steps.slice(1)] }).success).toBe(false)
    expect(
      translationOutputSchema(recipe).safeParse({
        ...ok,
        ingredients: [{ name: '', unit: null }, ...ok.ingredients.slice(1)],
      }).success
    ).toBe(false)
  })
})

describe('applyTranslation', () => {
  it('overlays text and keeps macros, tags, allergens, quantities and ids', () => {
    const out = applyTranslation(recipe, fr as never)
    expect(out.title).toBe(fr.title)
    expect(out.steps).toEqual(fr.steps)
    expect(out.ingredients.map((i) => i.name)).toEqual(fr.ingredients.map((i) => i.name))
    expect(out.ingredients.map((i) => i.quantity)).toEqual(recipe.ingredients.map((i) => i.quantity))
    expect(out.macros).toEqual(recipe.macros)
    expect(out.allergens).toEqual(recipe.allergens)
    expect(out.tags).toEqual(recipe.tags)
    expect(out.diet_tags).toEqual(recipe.diet_tags)
    expect(out.day_types).toEqual(recipe.day_types)
    expect(out.id).toBe(recipe.id)
  })
  it('ignores a translation with the wrong counts', () => {
    expect(applyTranslation(recipe, { ...fr, steps: ['one'] } as never)).toBe(recipe)
  })
})

describe('localizeRecipes', () => {
  const rows = SEED_TRANSLATIONS_FR.slice(0, 2).map((t) => ({ ...t, recipe_id: t.recipeId, source: 'seed' }))
  it('returns translated recipes and lists the ones without a translation', async () => {
    const { client } = makeNutritionFake({ recipe_translations: rows })
    const res = await localizeRecipes(client, SEED_RECIPES.slice(0, 3), 'fr')
    expect(res.recipes[0].title).toBe(SEED_TRANSLATIONS_FR[0].title)
    expect(res.recipes[2].title).toBe(SEED_RECIPES[2].title)
    expect(res.missing).toEqual([SEED_RECIPES[2].id])
  })
  it('never reports a recipe written in the locale as missing', async () => {
    const { client } = makeNutritionFake()
    expect((await localizeRecipes(client, SEED_RECIPES.slice(0, 3), 'en')).missing).toEqual([])
    const frBase = { ...SEED_RECIPES[0], base_locale: 'fr' }
    expect((await localizeRecipes(client, [frBase], 'fr')).missing).toEqual([])
  })
})
