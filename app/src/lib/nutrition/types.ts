import type { DietType, NutritionDayType, RecipeMacros, RecipeMealSlot } from '@/types/database'

export type { DietType, NutritionDayType, RecipeMacros, RecipeMealSlot }

export const DAY_TYPES: readonly NutritionDayType[] = [
  'rest',
  'easy',
  'quality',
  'long',
  'strength',
]
export const MEAL_SLOTS: readonly RecipeMealSlot[] = ['pre', 'during', 'post', 'main']
export const DIETS: readonly DietType[] = ['omnivore', 'vegetarian', 'vegan', 'pescatarian']
export const ALLERGENS = [
  'gluten',
  'dairy',
  'egg',
  'nuts',
  'peanut',
  'soy',
  'fish',
  'shellfish',
  'sesame',
] as const

/** Minimal dietary preferences used by ranking. */
export interface DietaryPreferences {
  diet: DietType
  allergies: string[]
  dislikes: string[]
  cuisines: string[]
}

export const DEFAULT_PREFERENCES: DietaryPreferences = {
  diet: 'omnivore',
  allergies: [],
  dislikes: [],
  cuisines: [],
}
