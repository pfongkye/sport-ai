import type { RecipeIngredient } from '@/types/database'
import { ALLERGENS } from './types'

type Allergen = (typeof ALLERGENS)[number]

/**
 * Ingredient keywords (English and French) per allergen tag. Matching is a case-insensitive
 * substring test, so it errs towards over-tagging, which is the safe direction: tags are
 * used to hard-exclude recipes for athletes with that allergy.
 */
const KEYWORDS: Record<Allergen, string[]> = {
  gluten: ['wheat', 'flour', 'bread', 'bagel', 'pasta', 'noodle', 'couscous', 'barley', 'rye', 'oat', 'granola', 'cracker', 'tortilla', 'wrap', 'semolina', 'seitan', 'blé', 'farine', 'pain', 'pâtes', 'avoine', 'orge', 'seigle'],
  dairy: ['milk', 'cheese', 'yogurt', 'yoghurt', 'butter', 'cream', 'whey', 'casein', 'kefir', 'skyr', 'feta', 'mozzarella', 'parmesan', 'lait', 'fromage', 'yaourt', 'beurre', 'crème'],
  egg: ['egg', 'mayonnaise', 'meringue', 'oeuf', 'œuf'],
  nuts: ['almond', 'walnut', 'cashew', 'hazelnut', 'pecan', 'pistachio', 'macadamia', 'brazil nut', 'amande', 'noix', 'noisette'],
  peanut: ['peanut', 'cacahuète', 'cacahuete', 'arachide'],
  soy: ['soy', 'tofu', 'tempeh', 'edamame', 'miso', 'soja'],
  fish: ['salmon', 'tuna', 'cod', 'sardine', 'anchov', 'trout', 'mackerel', 'haddock', 'fish', 'saumon', 'thon', 'poisson', 'morue'],
  shellfish: ['shrimp', 'prawn', 'crab', 'lobster', 'mussel', 'oyster', 'clam', 'scallop', 'squid', 'crevette', 'moule', 'huître', 'homard'],
  sesame: ['sesame', 'tahini', 'sésame'],
}

/** Allergen tags implied by the ingredient names. */
export function deriveAllergens(ingredients: Pick<RecipeIngredient, 'name'>[]): string[] {
  const names = ingredients.map((i) =>
    i.name
      .toLowerCase()
      // plant "butters" and "milks" are not dairy (the nut or grain keyword still matches)
      .replace(/\b(peanut|almond|cashew|hazelnut|nut|cocoa|shea|apple|seed)\s+butter\b/g, '$1 spread')
      .replace(/\b(oat|almond|soy|rice|coconut|cashew|hazelnut)\s+milk\b/g, '$1 drink')
  )
  return ALLERGENS.filter((a) => KEYWORDS[a].some((k) => names.some((n) => n.includes(k))))
}

export type AllergenResult = { ok: true; allergens: string[] } | { ok: false; error: string }

/**
 * Allergen tags for a user- or AI-created recipe.
 * - Declared tags must be known tags. They are merged with the derived ones, so a recipe can
 *   never be tagged with fewer allergens than its ingredients imply.
 * - When tags are omitted they are derived from the ingredients.
 * - When nothing is declared and nothing can be derived, the recipe is rejected: the author must
 *   state explicitly (an empty list) that it contains none.
 */
export function resolveAllergens(
  declared: unknown,
  ingredients: Pick<RecipeIngredient, 'name'>[]
): AllergenResult {
  const derived = deriveAllergens(ingredients)
  if (declared === undefined || declared === null) {
    if (derived.length === 0) {
      return {
        ok: false,
        error: 'Allergen tags are required. Pass allergens (use an empty list only when the recipe has none).',
      }
    }
    return { ok: true, allergens: derived }
  }
  if (!Array.isArray(declared) || declared.some((a) => typeof a !== 'string')) {
    return { ok: false, error: 'allergens must be a list of allergen tags.' }
  }
  const tags = [...new Set((declared as string[]).map((a) => a.trim().toLowerCase()))]
  const unknown = tags.filter((a) => !(ALLERGENS as readonly string[]).includes(a))
  if (unknown.length) {
    return { ok: false, error: `Unknown allergen tags: ${unknown.join(', ')}. Allowed: ${ALLERGENS.join(', ')}.` }
  }
  return { ok: true, allergens: ALLERGENS.filter((a) => tags.includes(a) || derived.includes(a)) }
}
