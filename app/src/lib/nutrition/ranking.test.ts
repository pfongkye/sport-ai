import { describe, it, expect } from 'vitest'
import {
  fit,
  macroFit,
  freshnessPenalty,
  isExcluded,
  likeMultiplier,
  matchesDiet,
  pickRecommendations,
  rankRecipes,
  scoreRecipe,
  type RankableRecipe,
  type RankingContext,
} from './ranking'
import { DEFAULT_PREFERENCES } from './types'

const target = { kcal: 600, protein_g: 30, carbs_g: 90, fat_g: 15 }

function recipe(id: string, over: Partial<RankableRecipe> = {}): RankableRecipe {
  return {
    id,
    title: `Recipe ${id}`,
    ingredients: [{ name: 'rice', quantity: 100, unit: 'g' }],
    macros: target,
    day_types: ['long'],
    meal_slot: 'main',
    diet_tags: ['vegan', 'vegetarian', 'pescatarian'],
    allergens: [],
    tags: [],
    ...over,
  }
}

const ctx = (over: Partial<RankingContext> = {}): RankingContext => ({
  dayType: 'long',
  slot: 'main',
  target,
  preferences: DEFAULT_PREFERENCES,
  ...over,
})

describe('macroFit with no or partial target', () => {
  it('is neutral with no target, so an unknown weight cannot favour a recipe by size', () => {
    expect(macroFit(target, null)).toBe(1)
    expect(macroFit({ ...target, kcal: 5000, carbs_g: 900 }, null)).toBe(1)
    expect(macroFit(target, {})).toBe(1)
  })
  it('counts only the fields given', () => {
    expect(macroFit(target, { carbs_g: 90, protein_g: 30 })).toBe(1)
    expect(macroFit({ ...target, carbs_g: 45 }, { carbs_g: 90 })).toBeCloseTo(0.5, 5)
  })
  it('fit without a target depends on the day type only', () => {
    const big = recipe('big', { macros: { kcal: 3000, protein_g: 5, carbs_g: 500, fat_g: 10 } })
    expect(fit(big, ctx({ target: null }))).toBe(fit(recipe('a'), ctx({ target: null })))
  })
})

describe('fit', () => {
  it('requires the slot to match', () => {
    expect(fit(recipe('a', { meal_slot: 'pre' }), ctx())).toBe(0)
  })
  it('prefers the matching day type', () => {
    expect(fit(recipe('a'), ctx())).toBeGreaterThan(
      fit(recipe('b', { day_types: ['rest'] }), ctx())
    )
  })
  it('prefers closer macros', () => {
    const far = recipe('b', { macros: { kcal: 200, protein_g: 5, carbs_g: 20, fat_g: 5 } })
    expect(fit(recipe('a'), ctx())).toBeGreaterThan(fit(far, ctx()))
    expect(fit(far, ctx())).toBeGreaterThan(0)
  })
})

describe('likes and freshness', () => {
  it('likeMultiplier grows logarithmically', () => {
    expect(likeMultiplier(0)).toBe(1)
    expect(likeMultiplier(10)).toBeGreaterThan(likeMultiplier(1))
    expect(likeMultiplier(100) - likeMultiplier(10)).toBeLessThan(
      likeMultiplier(10) - likeMultiplier(0)
    )
  })
  it('liked recipe outranks an otherwise equal one', () => {
    const ranked = rankRecipes([recipe('a'), recipe('b')], ctx({ likeCounts: { b: 5 } }))
    expect(ranked[0].recipe.id).toBe('b')
  })
  it('freshnessPenalty is 1 when unseen, low when recent, 1 after the window', () => {
    expect(freshnessPenalty(undefined)).toBe(1)
    expect(freshnessPenalty(0)).toBeCloseTo(0.2)
    expect(freshnessPenalty(7)).toBeGreaterThan(freshnessPenalty(1))
    expect(freshnessPenalty(30)).toBe(1)
  })
  it('recently suggested recipe drops below a fresh one', () => {
    const ranked = rankRecipes(
      [recipe('a'), recipe('b')],
      ctx({ daysSinceSuggested: new Map([['a', 1]]) })
    )
    expect(ranked[0].recipe.id).toBe('b')
  })
})

describe('penalties', () => {
  it('skipped recipes are penalised', () => {
    const base = scoreRecipe(recipe('a'), ctx())!.score
    expect(scoreRecipe(recipe('a'), ctx({ skippedIds: new Set(['a']) }))!.score).toBeCloseTo(
      base * 0.5
    )
    expect(scoreRecipe(recipe('a'), ctx({ skippedIds: ['a'] }))!.score).toBeLessThan(base)
  })
  it('disliked ingredients are penalised but not excluded', () => {
    const prefs = { ...DEFAULT_PREFERENCES, dislikes: ['Rice'] }
    const s = scoreRecipe(recipe('a'), ctx({ preferences: prefs }))
    expect(s).not.toBeNull()
    expect(s!.score).toBeLessThan(scoreRecipe(recipe('a'), ctx())!.score)
  })
  it('cuisine preference boosts', () => {
    const prefs = { ...DEFAULT_PREFERENCES, cuisines: ['japanese'] }
    const r = recipe('a', { tags: ['japanese'] })
    expect(scoreRecipe(r, ctx({ preferences: prefs }))!.score).toBeGreaterThan(
      scoreRecipe(r, ctx())!.score
    )
  })
})

describe('hard exclusion', () => {
  it('excludes by allergen tag', () => {
    const r = recipe('a', { allergens: ['nuts'] })
    expect(isExcluded(r, { ...DEFAULT_PREFERENCES, allergies: ['nuts'] })).toBe(true)
    expect(
      scoreRecipe(r, ctx({ preferences: { ...DEFAULT_PREFERENCES, allergies: ['Nuts'] } }))
    ).toBeNull()
  })
  it('excludes by ingredient name even when the tag is missing', () => {
    const r = recipe('a', { ingredients: [{ name: 'Peanut butter', quantity: 2, unit: 'tbsp' }] })
    expect(isExcluded(r, { ...DEFAULT_PREFERENCES, allergies: ['peanut'] })).toBe(true)
  })
  it('diet hierarchy', () => {
    const veg = recipe('v', { diet_tags: ['vegetarian', 'pescatarian'] })
    const fish = recipe('f', { diet_tags: ['pescatarian'] })
    const meat = recipe('m', { diet_tags: [] })
    expect(matchesDiet(meat, 'omnivore')).toBe(true)
    expect(matchesDiet(meat, 'pescatarian')).toBe(false)
    expect(matchesDiet(fish, 'pescatarian')).toBe(true)
    expect(matchesDiet(fish, 'vegetarian')).toBe(false)
    expect(matchesDiet(veg, 'vegetarian')).toBe(true)
    expect(matchesDiet(veg, 'vegan')).toBe(false)
  })
  it('rankRecipes drops excluded and wrong-slot recipes', () => {
    const list = [
      recipe('a'),
      recipe('b', { allergens: ['gluten'] }),
      recipe('c', { meal_slot: 'post' }),
    ]
    const ranked = rankRecipes(
      list,
      ctx({ preferences: { ...DEFAULT_PREFERENCES, allergies: ['gluten'] } })
    )
    expect(ranked.map((r) => r.recipe.id)).toEqual(['a'])
  })
})

describe('pickRecommendations', () => {
  const list = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => recipe(id))
  const c = ctx({ likeCounts: { a: 9, b: 6, c: 4, d: 2, e: 1, f: 0 } })

  it('without exploration returns the top picks in order', () => {
    const out = pickRecommendations(list, c, 3, () => 0.99)
    expect(out.map((r) => r.recipe.id)).toEqual(['a', 'b', 'c'])
    expect(out.some((r) => r.exploratory)).toBe(false)
  })
  it('exploration takes one from the lower half', () => {
    const seq = [0.1, 0.0, 0.99, 0.99] // first pick explores, index 0 of lower half
    let i = 0
    const out = pickRecommendations(list, c, 3, () => seq[i++] ?? 0.99)
    expect(out[0].exploratory).toBe(true)
    expect(['d', 'e', 'f']).toContain(out[0].recipe.id)
    expect(out.slice(1).map((r) => r.recipe.id)).toEqual(['a', 'b'])
  })
  it('never repeats a recipe and stops when the pool is empty', () => {
    const out = pickRecommendations(list, c, 10, () => 0.1)
    expect(new Set(out.map((r) => r.recipe.id)).size).toBe(out.length)
    expect(out).toHaveLength(6)
  })
  it('exploration rate is about 20% over many draws', () => {
    let seed = 42
    const rng = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
    let explored = 0
    const n = 2000
    for (let i = 0; i < n; i++) {
      if (pickRecommendations(list, c, 1, rng)[0].exploratory) explored++
    }
    expect(explored / n).toBeGreaterThan(0.15)
    expect(explored / n).toBeLessThan(0.25)
  })
  it('never explores into excluded recipes', () => {
    const l = [...list, recipe('x', { allergens: ['nuts'] })]
    const out = pickRecommendations(
      l,
      { ...c, preferences: { ...DEFAULT_PREFERENCES, allergies: ['nuts'] } },
      10,
      () => 0.1
    )
    expect(out.find((r) => r.recipe.id === 'x')).toBeUndefined()
  })
})
