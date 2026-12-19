/**
 * Deterministic food composition. This is the ONLY source of meal macros: models identify foods and
 * estimate grams, code looks the nutrition up. A food we cannot match returns `macros: null` and is
 * flagged, it is never guessed. The local table is per 100 g (typical values, cooked unless the
 * name says otherwise); USDA FoodData Central is an optional fallback (USDA_API_KEY).
 */

export interface FoodMacros {
  kcal: number
  protein_g: number
  carbs_g: number
  fat_g: number
  fiber_g: number
}

export interface FoodEntry {
  id: string
  /** English and French names, already normalized (see `normalizeFoodName`). */
  names: string[]
  per100g: FoodMacros
}

/** What a model (or the athlete) says was eaten. No nutrition values. */
export interface MealItemInput {
  name: string
  grams: number
  confidence?: number
}

export interface MealItem {
  name: string
  grams: number
  confidence: number
  /** Table id (`rice_cooked`) or `usda:<fdcId>`; null when the food is unknown. */
  food_id: string | null
  /** Computed for `grams`; null when the food is unknown. */
  macros: FoodMacros | null
  /** False when the food is unknown: the UI asks the athlete to pick or enter it. */
  matched: boolean
}

/** id, English names, French names (accents optional), then kcal, protein, carbs, fat, fiber per 100 g. */
type Row = [string, string[], string[], number, number, number, number, number]

const ROWS: Row[] = [
  ['rice_cooked', ['cooked rice', 'white rice', 'rice'], ['riz cuit', 'riz blanc', 'riz'], 130, 2.7, 28, 0.3, 0.4],
  ['brown_rice_cooked', ['brown rice'], ['riz complet'], 123, 2.7, 26, 1, 1.6],
  ['pasta_cooked', ['pasta', 'spaghetti', 'penne', 'noodles'], ['pâtes', 'pates', 'spaghettis', 'nouilles'], 158, 5.8, 31, 0.9, 1.8],
  ['bread_white', ['white bread', 'bread', 'baguette', 'toast'], ['pain blanc', 'pain', 'baguette', 'pain grillé'], 265, 9, 49, 3.2, 2.7],
  ['bread_whole', ['whole wheat bread', 'wholemeal bread', 'brown bread'], ['pain complet'], 247, 13, 41, 3.4, 7],
  ['oats', ['oats', 'rolled oats', 'oatmeal'], ["flocons d'avoine", 'avoine'], 379, 13, 67, 6.5, 10],
  ['porridge', ['porridge'], ['porridge'], 71, 2.5, 12, 1.5, 1.7],
  ['potato_boiled', ['potato', 'potatoes', 'boiled potato'], ['pomme de terre', 'pommes de terre', 'patate'], 87, 1.9, 20, 0.1, 1.8],
  ['sweet_potato', ['sweet potato'], ['patate douce'], 90, 2, 21, 0.2, 3.3],
  ['french_fries', ['french fries', 'fries'], ['frites'], 312, 3.4, 41, 15, 3.8],
  ['quinoa_cooked', ['quinoa'], ['quinoa'], 120, 4.4, 21, 1.9, 2.8],
  ['couscous_cooked', ['couscous'], ['couscous', 'semoule'], 112, 3.8, 23, 0.2, 1.4],
  ['chicken_breast', ['chicken breast', 'chicken'], ['blanc de poulet', 'poulet'], 165, 31, 0, 3.6, 0],
  ['beef_lean', ['beef', 'steak', 'ground beef', 'minced beef'], ['boeuf', 'bœuf', 'steak', 'viande hachée'], 217, 26, 0, 12, 0],
  ['pork', ['pork', 'pork chop'], ['porc', 'côtelette de porc'], 242, 27, 0, 14, 0],
  ['ham', ['ham'], ['jambon'], 145, 21, 1.5, 6, 0],
  ['bacon', ['bacon'], ['bacon', 'lard'], 541, 37, 1.4, 42, 0],
  ['turkey', ['turkey'], ['dinde'], 135, 30, 0, 1, 0],
  ['salmon', ['salmon'], ['saumon'], 208, 20, 0, 13, 0],
  ['tuna', ['tuna'], ['thon'], 132, 29, 0, 1, 0],
  ['white_fish', ['white fish', 'cod', 'fish'], ['poisson blanc', 'cabillaud', 'poisson'], 105, 23, 0, 0.9, 0],
  ['shrimp', ['shrimp', 'prawns'], ['crevettes'], 99, 24, 0.2, 0.3, 0],
  ['egg', ['egg', 'eggs', 'boiled egg', 'fried egg', 'scrambled eggs'], ['oeuf', 'œuf', 'oeufs', 'œufs', 'omelette'], 143, 12.6, 0.7, 9.5, 0],
  ['tofu', ['tofu'], ['tofu'], 144, 17, 3, 8, 2.3],
  ['lentils_cooked', ['lentils'], ['lentilles'], 116, 9, 20, 0.4, 7.9],
  ['chickpeas_cooked', ['chickpeas'], ['pois chiches'], 164, 8.9, 27, 2.6, 7.6],
  ['beans', ['beans', 'black beans', 'kidney beans'], ['haricots rouges', 'haricots noirs', 'haricots'], 132, 8.9, 24, 0.5, 8.7],
  ['milk', ['milk', 'whole milk'], ['lait', 'lait entier'], 61, 3.2, 4.8, 3.3, 0],
  ['milk_skim', ['skim milk', 'semi skimmed milk'], ['lait écrémé', 'lait demi écrémé'], 42, 3.4, 5, 1, 0],
  ['yogurt_plain', ['yogurt', 'yoghurt'], ['yaourt', 'yogourt'], 61, 3.5, 4.7, 3.3, 0],
  ['greek_yogurt', ['greek yogurt', 'skyr'], ['yaourt grec', 'skyr'], 97, 9, 3.9, 5, 0],
  ['cheese', ['cheese', 'cheddar', 'emmental'], ['fromage', 'emmental', 'comté'], 380, 25, 1.3, 31, 0],
  ['mozzarella', ['mozzarella'], ['mozzarella'], 280, 28, 3.1, 17, 0],
  ['butter', ['butter'], ['beurre'], 717, 0.9, 0.1, 81, 0],
  ['olive_oil', ['olive oil', 'oil'], ["huile d'olive", 'huile'], 884, 0, 0, 100, 0],
  ['peanut_butter', ['peanut butter'], ['beurre de cacahuète', 'beurre de cacahuètes'], 588, 25, 20, 50, 6],
  ['almonds', ['almonds', 'nuts', 'mixed nuts'], ['amandes', 'noix', 'noix mélangées'], 579, 21, 22, 50, 12.5],
  ['walnuts', ['walnuts'], ['noix de grenoble'], 654, 15, 14, 65, 6.7],
  ['banana', ['banana'], ['banane'], 89, 1.1, 23, 0.3, 2.6],
  ['apple', ['apple'], ['pomme'], 52, 0.3, 14, 0.2, 2.4],
  ['orange', ['orange'], ['orange'], 47, 0.9, 12, 0.1, 2.4],
  ['strawberries', ['strawberries', 'strawberry'], ['fraises', 'fraise'], 32, 0.7, 7.7, 0.3, 2],
  ['blueberries', ['blueberries'], ['myrtilles'], 57, 0.7, 14, 0.3, 2.4],
  ['grapes', ['grapes'], ['raisin', 'raisins'], 69, 0.7, 18, 0.2, 0.9],
  ['dates', ['dates', 'date'], ['dattes', 'datte'], 282, 2.5, 75, 0.4, 8],
  ['raisins', ['raisins', 'dried fruit'], ['raisins secs', 'fruits secs'], 299, 3.1, 79, 0.5, 3.7],
  ['avocado', ['avocado'], ['avocat'], 160, 2, 8.5, 14.7, 6.7],
  ['tomato', ['tomato', 'tomatoes'], ['tomate', 'tomates'], 18, 0.9, 3.9, 0.2, 1.2],
  ['cucumber', ['cucumber'], ['concombre'], 15, 0.7, 3.6, 0.1, 0.5],
  ['carrot', ['carrot', 'carrots'], ['carotte', 'carottes'], 41, 0.9, 9.6, 0.2, 2.8],
  ['broccoli', ['broccoli'], ['brocoli', 'brocolis'], 34, 2.8, 6.6, 0.4, 2.6],
  ['spinach', ['spinach'], ['épinards'], 23, 2.9, 3.6, 0.4, 2.2],
  ['lettuce', ['lettuce', 'salad', 'green salad'], ['salade', 'salade verte', 'laitue'], 15, 1.4, 2.9, 0.2, 1.3],
  ['zucchini', ['zucchini', 'courgette'], ['courgette', 'courgettes'], 17, 1.2, 3.1, 0.3, 1],
  ['green_beans', ['green beans'], ['haricots verts'], 31, 1.8, 7, 0.2, 2.7],
  ['mushrooms', ['mushrooms'], ['champignons'], 22, 3.1, 3.3, 0.3, 1],
  ['corn', ['corn', 'sweetcorn'], ['maïs', 'mais'], 96, 3.4, 21, 1.5, 2.4],
  ['pizza', ['pizza'], ['pizza'], 266, 11, 33, 10, 2.3],
  ['burger', ['burger', 'hamburger', 'cheeseburger'], ['burger', 'hamburger'], 295, 17, 24, 14, 1.3],
  ['sandwich', ['sandwich'], ['sandwich'], 250, 12, 30, 9, 2],
  ['croissant', ['croissant'], ['croissant'], 406, 8.2, 46, 21, 2.6],
  ['pancakes', ['pancakes', 'pancake'], ['pancakes', 'crêpes', 'crêpe'], 227, 6.4, 28, 9, 1.2],
  ['cereal', ['cereal', 'corn flakes', 'granola'], ['céréales', 'corn flakes', 'granola'], 378, 8, 84, 1.5, 3],
  ['energy_bar', ['energy bar', 'cereal bar', 'protein bar'], ['barre de céréales', 'barre énergétique', 'barre protéinée'], 400, 10, 65, 10, 4],
  ['energy_gel', ['energy gel'], ['gel énergétique'], 260, 0, 65, 0, 0],
  ['chocolate_dark', ['dark chocolate', 'chocolate'], ['chocolat noir', 'chocolat'], 546, 4.9, 61, 31, 7],
  ['cookie', ['cookie', 'cookies', 'biscuit'], ['biscuit', 'biscuits', 'cookie'], 488, 5.7, 64, 24, 2.3],
  ['cake', ['cake'], ['gâteau'], 350, 5, 50, 15, 1],
  ['ice_cream', ['ice cream'], ['glace', 'crème glacée'], 207, 3.5, 24, 11, 0.7],
  ['honey', ['honey'], ['miel'], 304, 0.3, 82, 0, 0.2],
  ['jam', ['jam'], ['confiture'], 250, 0.4, 64, 0.1, 1],
  ['sugar', ['sugar'], ['sucre'], 387, 0, 100, 0, 0],
  ['orange_juice', ['orange juice', 'juice'], ["jus d'orange", 'jus'], 45, 0.7, 10.4, 0.2, 0.2],
  ['cola', ['cola', 'soda', 'soft drink'], ['coca', 'soda', 'boisson gazeuse'], 42, 0, 10.6, 0, 0],
  ['sports_drink', ['sports drink', 'isotonic drink'], ['boisson isotonique', "boisson de l'effort"], 26, 0, 6.5, 0, 0],
  ['beer', ['beer'], ['bière'], 43, 0.5, 3.6, 0, 0],
  ['wine', ['wine', 'red wine', 'white wine'], ['vin', 'vin rouge', 'vin blanc'], 85, 0.1, 2.6, 0, 0],
  ['coffee', ['coffee', 'black coffee'], ['café'], 2, 0.1, 0, 0, 0],
  ['tea', ['tea'], ['thé'], 1, 0, 0.2, 0, 0],
  ['water', ['water'], ['eau'], 0, 0, 0, 0, 0],
  ['soup_vegetable', ['vegetable soup', 'soup'], ['soupe de légumes', 'soupe'], 35, 1.2, 6, 0.7, 1.5],
  ['mayonnaise', ['mayonnaise', 'mayo'], ['mayonnaise', 'mayo'], 680, 1, 0.6, 75, 0],
  ['ketchup', ['ketchup'], ['ketchup'], 101, 1, 27, 0.1, 0.3],
]

const DESCRIPTORS = new Set([
  'cooked', 'boiled', 'grilled', 'roasted', 'steamed', 'baked', 'fried', 'fresh', 'raw', 'plain', 'sliced',
  'chopped', 'large', 'small', 'medium', 'a', 'an', 'the', 'of', 'some', 'with', 'and', 'portion', 'bowl', 'slice',
  'cuit', 'cuite', 'cuits', 'cuites', 'bouilli', 'grille', 'grillee', 'roti', 'rotie', 'vapeur', 'frais', 'fraiche',
  'cru', 'crue', 'nature', 'grand', 'grande', 'petit', 'petite', 'un', 'une', 'de', 'du', 'des', 'la', 'le', 'les', 'd', 'l',
])

/** Lowercase, accents and punctuation removed, single spaces. */
export function normalizeFoodName(name: string): string {
  return name
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Crude plural handling so "carrots" and "carrot" meet. */
function stem(token: string): string {
  return token.length > 3 && /[sx]$/.test(token) ? token.slice(0, -1) : token
}

const key = (name: string) =>
  normalizeFoodName(name)
    .split(' ')
    .filter(Boolean)
    .map(stem)
    .join(' ')

export const FOODS: FoodEntry[] = ROWS.map(([id, en, fr, kcal, protein_g, carbs_g, fat_g, fiber_g]) => ({
  id,
  names: [...en, ...fr].map(normalizeFoodName),
  per100g: { kcal, protein_g, carbs_g, fat_g, fiber_g },
}))

const INDEX: Map<string, FoodEntry> = (() => {
  const m = new Map<string, FoodEntry>()
  for (const f of FOODS) for (const n of f.names) if (!m.has(key(n))) m.set(key(n), f)
  return m
})()

/** Name without cooking/size words and articles, e.g. "a bowl of cooked rice" -> ["rice"]. */
function coreTokens(name: string): string[] {
  return normalizeFoodName(name)
    .split(' ')
    .filter((t) => t && !DESCRIPTORS.has(t))
}

/**
 * Finds the table entry for a food name (English or French). Exact alias after dropping descriptors
 * like "cooked" or "grilled"; no fuzzy guessing, so "rice pudding" does NOT match "rice".
 */
export function matchFood(name: string): FoodEntry | null {
  const full = INDEX.get(key(name))
  if (full) return full
  const core = coreTokens(name).map(stem).join(' ')
  return core ? (INDEX.get(core) ?? null) : null
}

const round = (n: number, d: number) => {
  const f = 10 ** d
  return Math.round(n * f) / f
}

function scale(per100g: FoodMacros, grams: number): FoodMacros {
  const k = grams / 100
  return {
    kcal: Math.round(per100g.kcal * k),
    protein_g: round(per100g.protein_g * k, 1),
    carbs_g: round(per100g.carbs_g * k, 1),
    fat_g: round(per100g.fat_g * k, 1),
    fiber_g: round(per100g.fiber_g * k, 1),
  }
}

export const MAX_ITEM_GRAMS = 5000

/** Grams clamped to a sane range; NaN or negative become 0. */
export function cleanGrams(grams: unknown): number {
  const n = typeof grams === 'number' ? grams : Number(grams)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(Math.round(n), MAX_ITEM_GRAMS)
}

/**
 * Macros for one item from the table (or a `food` found elsewhere, e.g. USDA). Any `macros` or other
 * extra field on the input is ignored: the output is built only from name, grams, confidence and the
 * looked-up food.
 */
export function computeItemMacros(
  item: MealItemInput,
  food: { id: string; per100g: FoodMacros } | null = matchFood(item.name)
): MealItem {
  const grams = cleanGrams(item.grams)
  const c = typeof item.confidence === 'number' && Number.isFinite(item.confidence) ? item.confidence : 1
  const confidence = Math.min(1, Math.max(0, c))
  const name = String(item.name).trim().slice(0, 80)
  if (!food) return { name, grams, confidence, food_id: null, macros: null, matched: false }
  return { name, grams, confidence, food_id: food.id, macros: scale(food.per100g, grams), matched: true }
}

export interface MacroTotals extends FoodMacros {
  /** Items without macros (unknown foods): the totals are a lower bound when this is above 0. */
  unmatched: number
}

export const EMPTY_TOTALS: MacroTotals = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, unmatched: 0 }

/** Sums known items; unknown ones are counted, never estimated. */
export function sumMacros(items: Array<Pick<MealItem, 'macros'>>): MacroTotals {
  const t = { ...EMPTY_TOTALS }
  for (const i of items) {
    if (!i.macros) {
      t.unmatched += 1
      continue
    }
    t.kcal += i.macros.kcal
    t.protein_g += i.macros.protein_g
    t.carbs_g += i.macros.carbs_g
    t.fat_g += i.macros.fat_g
    t.fiber_g += i.macros.fiber_g
  }
  return {
    kcal: Math.round(t.kcal),
    protein_g: round(t.protein_g, 1),
    carbs_g: round(t.carbs_g, 1),
    fat_g: round(t.fat_g, 1),
    fiber_g: round(t.fiber_g, 1),
    unmatched: t.unmatched,
  }
}

// --- optional USDA FoodData Central fallback -------------------------------------------------

type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json: () => Promise<unknown> }>

interface UsdaNutrient {
  nutrientId?: number
  nutrientNumber?: string
  value?: number
}
interface UsdaFood {
  fdcId?: number
  description?: string
  foodNutrients?: UsdaNutrient[]
}

const USDA_URL = 'https://api.nal.usda.gov/fdc/v1/foods/search'
// nutrientId / legacy nutrientNumber for energy (kcal), protein, carbs, fat, fiber.
const USDA_IDS: Array<[keyof FoodMacros, number, string]> = [
  ['kcal', 1008, '208'],
  ['protein_g', 1003, '203'],
  ['carbs_g', 1005, '205'],
  ['fat_g', 1004, '204'],
  ['fiber_g', 1079, '291'],
]

/**
 * Looks a food up in USDA FoodData Central (Foundation and SR Legacy, values per 100 g). Returns null
 * without a key, on any error, or when the top hit does not contain every word of the query, so a
 * loose search result is never passed off as the food. Never throws.
 */
export async function lookupUsda(
  name: string,
  opts: { apiKey?: string | null; fetchFn?: FetchLike } = {}
): Promise<{ id: string; per100g: FoodMacros } | null> {
  const apiKey = opts.apiKey === undefined ? process.env.USDA_API_KEY : opts.apiKey
  const words = coreTokens(name).map(stem)
  if (!apiKey || words.length === 0) return null
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchLike)
  try {
    const url =
      `${USDA_URL}?query=${encodeURIComponent(words.join(' '))}&pageSize=1` +
      `&dataType=${encodeURIComponent('Foundation,SR Legacy')}&api_key=${encodeURIComponent(apiKey)}`
    const res = await fetchFn(url, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) return null
    const body = (await res.json()) as { foods?: UsdaFood[] }
    const hit = body.foods?.[0]
    if (!hit?.fdcId || !hit.description || !hit.foodNutrients) return null
    const desc = new Set(normalizeFoodName(hit.description).split(' ').map(stem))
    if (!words.every((w) => desc.has(w))) return null
    const per100g: FoodMacros = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 }
    for (const [field, id, num] of USDA_IDS) {
      const n = hit.foodNutrients.find((x) => x.nutrientId === id || x.nutrientNumber === num)
      if (typeof n?.value === 'number' && n.value >= 0) per100g[field] = n.value
    }
    if (per100g.kcal <= 0 && per100g.protein_g <= 0 && per100g.carbs_g <= 0 && per100g.fat_g <= 0) return null
    return { id: `usda:${hit.fdcId}`, per100g }
  } catch {
    return null
  }
}

/**
 * Items with macros: local table first, then USDA for what the table does not know, else flagged
 * unmatched. `usda` can be replaced in tests; it defaults to the real lookup (a no-op without a key).
 */
export async function computeMealItems(
  items: MealItemInput[],
  usda: (name: string) => Promise<{ id: string; per100g: FoodMacros } | null> = (n) => lookupUsda(n)
): Promise<MealItem[]> {
  // Bounded concurrency and one lookup per distinct name keep a large request from fanning out to USDA.
  const cache = new Map<string, ReturnType<typeof usda>>()
  const lookup = (name: string) => {
    const key = name.trim().toLowerCase()
    let hit = cache.get(key)
    if (!hit) cache.set(key, (hit = usda(name)))
    return hit
  }
  const out: MealItem[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = computeItemMacros(items[i], matchFood(items[i].name) ?? (await lookup(items[i].name)))
    }
  }
  await Promise.all(Array.from({ length: Math.min(USDA_CONCURRENCY, items.length) }, worker))
  return out
}

const USDA_CONCURRENCY = 4
