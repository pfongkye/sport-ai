import { describe, it, expect } from 'vitest'
import { SEED_RECIPES } from './seed-recipes'
import { slotTargets } from './day-type'
import { DAY_TYPES, MEAL_SLOTS, ALLERGENS } from './types'
import { isExcluded } from './ranking'
import { DEFAULT_PREFERENCES } from './types'

// Ingredient keywords that imply an allergen. Seed recipes must tag them.
const ALLERGEN_WORDS: Record<string, RegExp> = {
  gluten: /bread|bagel|pasta|noodle|oats|granola|tortilla|lasagna|toast/i,
  dairy:
    /(?<!coconut )milk(?! drink)|yogurt|cheese|(?<!peanut |almond )butter|ricotta|mozzarella|feta|cream/i,
  egg: /\begg/i,
  nuts: /almond|walnut|cashew|hazelnut|pistachio/i,
  peanut: /peanut/i,
  soy: /soy|tofu|miso/i,
  fish: /salmon|tuna|cod|anchov/i,
  shellfish: /shrimp|prawn|crab|lobster/i,
  sesame: /sesame|tahini/i,
}
const MEAT = /chicken|beef|turkey|steak|pork|bacon|ham\b/i
const ANIMAL =
  /(?<!coconut )milk(?! drink)|yogurt|cheese|(?<!peanut |almond )butter|egg|honey|ricotta|mozzarella|feta|salmon|tuna|shrimp|chicken|beef|turkey|steak/i

describe('seed recipes', () => {
  it('has at least 28 recipes with unique ids and titles', () => {
    expect(SEED_RECIPES.length).toBeGreaterThanOrEqual(28)
    expect(new Set(SEED_RECIPES.map((r) => r.id)).size).toBe(SEED_RECIPES.length)
    expect(new Set(SEED_RECIPES.map((r) => r.title)).size).toBe(SEED_RECIPES.length)
  })

  it('every recipe has the required fields', () => {
    for (const r of SEED_RECIPES) {
      expect(r.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(r.ingredients.length, r.title).toBeGreaterThan(0)
      expect(r.steps.length, r.title).toBeGreaterThan(0)
      expect(r.emoji, r.title).toBeTruthy()
      expect(r.day_types.length, r.title).toBeGreaterThan(0)
      expect(new Set(r.day_types).size, r.title).toBe(r.day_types.length)
      for (const d of r.day_types) expect(DAY_TYPES).toContain(d)
      expect(MEAL_SLOTS).toContain(r.meal_slot)
      for (const a of r.allergens) expect(ALLERGENS as readonly string[]).toContain(a)
      expect(r.macros.kcal, r.title).toBeGreaterThan(0)
    }
  })

  it('macro kcal is consistent with grams (within 15%)', () => {
    for (const r of SEED_RECIPES) {
      const k = r.macros.protein_g * 4 + r.macros.carbs_g * 4 + r.macros.fat_g * 9
      expect(Math.abs(k - r.macros.kcal) / r.macros.kcal, r.title).toBeLessThan(0.15)
    }
  })

  it('covers every used day type and slot combination', () => {
    for (const dt of DAY_TYPES) {
      for (const { slot } of slotTargets(dt)) {
        const n = SEED_RECIPES.filter(
          (r) => r.meal_slot === slot && r.day_types.includes(dt)
        ).length
        expect(n, `${dt}/${slot}`).toBeGreaterThanOrEqual(1)
      }
    }
  })

  it('covers every day type and slot', () => {
    for (const dt of DAY_TYPES)
      expect(SEED_RECIPES.some((r) => r.day_types.includes(dt))).toBe(true)
    for (const s of MEAL_SLOTS) expect(SEED_RECIPES.some((r) => r.meal_slot === s)).toBe(true)
  })

  it('has vegan, vegetarian and pescatarian options', () => {
    for (const t of ['vegan', 'vegetarian', 'pescatarian']) {
      expect(SEED_RECIPES.filter((r) => r.diet_tags.includes(t)).length).toBeGreaterThanOrEqual(3)
    }
  })

  it('tags the allergens its ingredients imply', () => {
    for (const r of SEED_RECIPES) {
      const names = r.ingredients.map((i) => i.name)
      for (const [allergen, re] of Object.entries(ALLERGEN_WORDS)) {
        if (names.some((n) => re.test(n)))
          expect(r.allergens, `${r.title}: ${allergen}`).toContain(allergen)
      }
    }
  })

  it('diet tags agree with ingredients', () => {
    for (const r of SEED_RECIPES) {
      const names = r.ingredients.map((i) => i.name)
      if (r.diet_tags.includes('vegan'))
        expect(
          names.some((n) => ANIMAL.test(n)),
          r.title
        ).toBe(false)
      if (r.diet_tags.includes('vegetarian'))
        expect(
          names.some((n) => MEAT.test(n) || /salmon|tuna|shrimp/i.test(n)),
          r.title
        ).toBe(false)
    }
  })

  it('never offers a recipe that violates its own allergen tags', () => {
    for (const r of SEED_RECIPES) {
      for (const a of r.allergens) {
        expect(isExcluded(r, { ...DEFAULT_PREFERENCES, allergies: [a] }), `${r.title}/${a}`).toBe(
          true
        )
      }
    }
  })
})
