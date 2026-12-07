import { describe, it, expect } from 'vitest'
import { SEED_RECIPES } from './seed-recipes'
import { FR_UNITS, SEED_TRANSLATIONS_FR } from './seed-recipes-fr'

describe('French seed translations', () => {
  it('cover every seed recipe exactly once', () => {
    expect(SEED_TRANSLATIONS_FR.map((t) => t.recipeId).sort()).toEqual(SEED_RECIPES.map((r) => r.id).sort())
  })

  it.each(SEED_RECIPES.map((r) => [r.title, r] as const))('%s lines up with the English recipe', (_, r) => {
    const fr = SEED_TRANSLATIONS_FR.find((t) => t.recipeId === r.id)!
    expect(fr.locale).toBe('fr')
    expect(fr.title.trim()).not.toBe('')
    expect(fr.description.trim()).not.toBe('')
    expect(fr.ingredients).toHaveLength(r.ingredients.length)
    expect(fr.steps).toHaveLength(r.steps.length)
    fr.steps.forEach((s) => expect(s.trim()).not.toBe(''))
    r.ingredients.forEach((ing, i) => {
      expect(fr.ingredients[i].name.trim()).not.toBe('')
      // quantities are not translated; unit text is the French form of the English unit
      expect(fr.ingredients[i].unit).toBe(ing.unit === null ? null : (FR_UNITS[ing.unit] ?? ing.unit))
    })
  })
})
