import type { NutritionDayType, Recipe, RecipeMealSlot } from '@/types/database'

/**
 * Global seed recipes. Single source of truth: the INSERT block in
 * supabase/migrations/021_recipes.sql is generated from this list by
 * `seedRecipesSql()` (see seed-sql.ts); seed-sql.test.ts fails when they drift.
 * Regenerate with: UPDATE_SEED_SQL=1 npx vitest run src/lib/nutrition/seed-sql.test.ts
 */
export type SeedRecipe = Omit<
  Recipe,
  'owner_id' | 'image_path' | 'source' | 'visibility' | 'parent_recipe_id' | 'created_at' | 'base_locale'
>

type Level = 'vegan' | 'vegetarian' | 'pescatarian' | 'omnivore'
type Ing = [name: string, quantity: number | null, unit: string | null]

const DIET: Record<Level, string[]> = {
  vegan: ['vegan', 'vegetarian', 'pescatarian'],
  vegetarian: ['vegetarian', 'pescatarian'],
  pescatarian: ['pescatarian'],
  omnivore: [],
}

const R: NutritionDayType[] = ['rest']
const E: NutritionDayType[] = ['easy']
const Q: NutritionDayType[] = ['quality']
const L: NutritionDayType[] = ['long']
const S: NutritionDayType[] = ['strength']

function seed(
  n: number,
  title: string,
  emoji: string,
  meal_slot: RecipeMealSlot,
  day_types: NutritionDayType[],
  level: Level,
  allergens: string[],
  tags: string[],
  ings: Ing[],
  steps: string[],
  m: [kcal: number, protein: number, carbs: number, fat: number],
  description: string
): SeedRecipe {
  return {
    id: `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    title,
    description,
    emoji,
    meal_slot,
    day_types,
    diet_tags: DIET[level],
    allergens,
    tags,
    ingredients: ings.map(([name, quantity, unit]) => ({ name, quantity, unit })),
    steps,
    macros: { kcal: m[0], protein_g: m[1], carbs_g: m[2], fat_g: m[3] },
  }
}

export const SEED_RECIPES: SeedRecipe[] = [
  // Pre-workout
  seed(
    1,
    'Banana oat pancakes',
    '🥞',
    'pre',
    [...E, ...Q, ...S],
    'vegetarian',
    ['gluten', 'egg', 'dairy'],
    ['breakfast', 'quick'],
    [
      ['rolled oats', 60, 'g'],
      ['banana', 1, null],
      ['egg', 1, null],
      ['milk', 80, 'ml'],
      ['maple syrup', 1, 'tbsp'],
    ],
    [
      'Blend oats, banana, egg and milk.',
      'Cook small pancakes 2 min per side.',
      'Drizzle with maple syrup.',
    ],
    [420, 16, 70, 9],
    'Light, carb-forward pancakes to eat 2 hours before a session.'
  ),
  seed(
    2,
    'Rice cakes with maple and banana',
    '🍌',
    'pre',
    [...E, ...Q, ...L],
    'vegan',
    [],
    ['quick', 'low-fibre'],
    [
      ['rice cakes', 3, null],
      ['banana', 1, null],
      ['maple syrup', 1, 'tbsp'],
      ['pinch of salt', 1, 'pinch'],
    ],
    ['Slice the banana over the rice cakes.', 'Drizzle with maple syrup and add a pinch of salt.'],
    [300, 4, 68, 1],
    'Easy on the stomach, fast carbs 60 to 90 minutes before.'
  ),
  seed(
    3,
    'Overnight oats with berries',
    '🫐',
    'pre',
    [...E, ...L, ...S],
    'vegan',
    ['gluten'],
    ['breakfast', 'make-ahead'],
    [
      ['rolled oats', 70, 'g'],
      ['oat drink', 180, 'ml'],
      ['mixed berries', 80, 'g'],
      ['maple syrup', 1, 'tbsp'],
      ['chia seeds', 1, 'tbsp'],
    ],
    [
      'Stir oats, oat drink and chia in a jar.',
      'Chill overnight.',
      'Top with berries and maple syrup.',
    ],
    [410, 11, 72, 8],
    'Prepare the night before for an early morning session.'
  ),
  seed(
    4,
    'Toast with jam and peanut butter',
    '🍞',
    'pre',
    [...E, ...Q, ...S],
    'vegan',
    ['gluten', 'peanut'],
    ['quick', 'breakfast'],
    [
      ['white bread', 2, 'slices'],
      ['peanut butter', 1, 'tbsp'],
      ['strawberry jam', 2, 'tbsp'],
    ],
    ['Toast the bread.', 'Spread peanut butter then jam.'],
    [380, 11, 58, 11],
    'Classic pre-run snack with a little protein.'
  ),
  seed(
    5,
    'Greek yogurt, honey and granola',
    '🍯',
    'pre',
    [...R, ...E, ...S],
    'vegetarian',
    ['dairy', 'gluten'],
    ['breakfast', 'quick'],
    [
      ['Greek yogurt', 200, 'g'],
      ['granola', 40, 'g'],
      ['honey', 1, 'tbsp'],
      ['blueberries', 50, 'g'],
    ],
    ['Spoon yogurt into a bowl.', 'Top with granola, berries and honey.'],
    [360, 22, 52, 8],
    'Protein and carbs, ready in two minutes.'
  ),
  seed(
    6,
    'Date and oat energy bites',
    '🟤',
    'pre',
    [...E, ...Q, ...L],
    'vegan',
    ['gluten', 'nuts'],
    ['make-ahead', 'snack'],
    [
      ['dates', 100, 'g'],
      ['rolled oats', 50, 'g'],
      ['almond butter', 1, 'tbsp'],
      ['cocoa powder', 1, 'tbsp'],
    ],
    ['Blitz dates, oats, almond butter and cocoa.', 'Roll into 8 balls.', 'Chill 30 min.'],
    [320, 7, 58, 8],
    'Keep a batch in the fridge for pre-session fuel.'
  ),
  seed(
    7,
    'Bagel with jam',
    '🥯',
    'pre',
    [...Q, ...L],
    'vegan',
    ['gluten'],
    ['quick', 'low-fibre'],
    [
      ['plain bagel', 1, null],
      ['jam', 2, 'tbsp'],
      ['banana', 1, null],
    ],
    ['Toast the bagel.', 'Spread with jam and eat with the banana.'],
    [400, 11, 86, 2],
    'High carb and low fat for hard sessions.'
  ),
  seed(
    8,
    'Creamy rice pudding',
    '🍚',
    'pre',
    [...L, ...Q],
    'vegetarian',
    ['dairy'],
    ['comfort', 'low-fibre'],
    [
      ['white rice', 70, 'g'],
      ['milk', 300, 'ml'],
      ['sugar', 1, 'tbsp'],
      ['vanilla extract', 1, 'tsp'],
      ['cinnamon', 1, 'pinch'],
    ],
    ['Simmer rice with milk 20 min, stirring.', 'Sweeten and add vanilla and cinnamon.'],
    [390, 12, 74, 5],
    'Gentle on the gut, good three hours before a long effort.'
  ),

  // During
  seed(
    9,
    'Rice and date bars',
    '🍘',
    'during',
    [...L],
    'vegan',
    [],
    ['make-ahead', 'portable'],
    [
      ['sticky rice', 150, 'g'],
      ['dates', 60, 'g'],
      ['maple syrup', 1, 'tbsp'],
      ['sea salt', 1, 'pinch'],
    ],
    [
      'Mash cooked rice with chopped dates, syrup and salt.',
      'Press into a tray, chill and cut into 6 bars.',
    ],
    [260, 3, 60, 1],
    'Portable carbs for rides and long runs.'
  ),
  seed(
    10,
    'Banana and salted potato',
    '🥔',
    'during',
    [...L],
    'vegan',
    [],
    ['portable', 'cycling'],
    [
      ['baby potatoes', 150, 'g'],
      ['sea salt', 1, 'pinch'],
      ['banana', 1, null],
    ],
    ['Boil potatoes until tender and toss with salt.', 'Pack with the banana.'],
    [240, 5, 56, 1],
    'Real food alternative to gels on the bike.'
  ),
  seed(
    11,
    'Maple lemon drink mix',
    '🍋',
    'during',
    [...L, ...Q],
    'vegan',
    [],
    ['drink', 'hydration'],
    [
      ['water', 500, 'ml'],
      ['maple syrup', 2, 'tbsp'],
      ['lemon juice', 1, 'tbsp'],
      ['sea salt', 1, 'pinch'],
    ],
    ['Stir everything until dissolved.', 'Sip across the hour.'],
    [140, 0, 36, 0],
    'Simple carbs and sodium in a bottle.'
  ),
  seed(
    12,
    'Maple sweet potato bites',
    '🍠',
    'during',
    [...L],
    'vegan',
    [],
    ['portable', 'make-ahead'],
    [
      ['sweet potato', 200, 'g'],
      ['maple syrup', 1, 'tbsp'],
      ['sea salt', 1, 'pinch'],
    ],
    ['Roast cubes 25 min at 200 C.', 'Toss with maple syrup and salt.'],
    [230, 3, 54, 0],
    'Sweet and salty, easy to eat on the move.'
  ),

  // Post-workout
  seed(
    13,
    'Chocolate banana recovery smoothie',
    '🥤',
    'post',
    [...E, ...Q, ...L, ...S],
    'vegetarian',
    ['dairy'],
    ['drink', 'quick'],
    [
      ['milk', 300, 'ml'],
      ['banana', 1, null],
      ['cocoa powder', 1, 'tbsp'],
      ['Greek yogurt', 100, 'g'],
      ['honey', 1, 'tbsp'],
    ],
    ['Blend everything until smooth.'],
    [420, 24, 66, 8],
    'The classic 3:1 carb to protein recovery drink.'
  ),
  seed(
    14,
    'Tuna rice bowl',
    '🍣',
    'post',
    [...Q, ...L, ...S],
    'pescatarian',
    ['fish', 'soy', 'sesame'],
    ['bowl', 'japanese'],
    [
      ['cooked rice', 200, 'g'],
      ['tuna', 100, 'g'],
      ['cucumber', 0.5, null],
      ['soy sauce', 1, 'tbsp'],
      ['sesame seeds', 1, 'tsp'],
    ],
    ['Warm the rice.', 'Top with tuna and sliced cucumber.', 'Add soy sauce and sesame.'],
    [520, 38, 72, 9],
    'Fast protein and carbs after hard training.'
  ),
  seed(
    15,
    'Scrambled eggs on toast',
    '🍳',
    'post',
    [...E, ...S, ...R],
    'vegetarian',
    ['egg', 'gluten', 'dairy'],
    ['quick', 'breakfast'],
    [
      ['eggs', 3, null],
      ['bread', 2, 'slices'],
      ['butter', 1, 'tsp'],
      ['cherry tomatoes', 6, null],
    ],
    ['Scramble eggs gently in butter.', 'Serve on toast with tomatoes.'],
    [470, 28, 36, 22],
    'Complete protein with quick carbs.'
  ),
  seed(
    16,
    'Chicken and rice bowl',
    '🍗',
    'post',
    [...Q, ...L, ...S],
    'omnivore',
    [],
    ['bowl', 'meal-prep'],
    [
      ['chicken breast', 150, 'g'],
      ['cooked rice', 220, 'g'],
      ['broccoli', 100, 'g'],
      ['olive oil', 1, 'tsp'],
      ['lemon', 0.5, null],
    ],
    ['Pan-fry sliced chicken in oil.', 'Steam the broccoli.', 'Serve over rice with lemon.'],
    [610, 46, 78, 10],
    'A reliable post-session meal that batches well.'
  ),
  seed(
    17,
    'Tofu scramble wrap',
    '🌯',
    'post',
    [...E, ...S, ...Q],
    'vegan',
    ['soy', 'gluten'],
    ['quick', 'wrap'],
    [
      ['firm tofu', 150, 'g'],
      ['tortilla', 1, null],
      ['spinach', 40, 'g'],
      ['turmeric', 0.5, 'tsp'],
      ['olive oil', 1, 'tsp'],
    ],
    [
      'Crumble tofu into hot oil with turmeric.',
      'Add spinach until wilted.',
      'Roll in the tortilla.',
    ],
    [440, 29, 42, 17],
    'Plant protein hit with a quick wrap.'
  ),
  seed(
    18,
    'Cottage cheese and berry bowl',
    '🍓',
    'post',
    [...R, ...E, ...S],
    'vegetarian',
    ['dairy', 'gluten'],
    ['quick', 'high-protein'],
    [
      ['cottage cheese', 200, 'g'],
      ['mixed berries', 100, 'g'],
      ['honey', 1, 'tsp'],
      ['rolled oats', 30, 'g'],
    ],
    ['Spoon cottage cheese into a bowl.', 'Top with berries, oats and honey.'],
    [330, 29, 38, 7],
    'Slow-digesting casein, good before bed too.'
  ),
  seed(
    19,
    'Lentil soup with bread',
    '🍲',
    'post',
    [...E, ...R, ...S],
    'vegan',
    ['gluten'],
    ['soup', 'meal-prep'],
    [
      ['red lentils', 80, 'g'],
      ['carrot', 1, null],
      ['onion', 0.5, null],
      ['vegetable stock', 500, 'ml'],
      ['bread', 2, 'slices'],
    ],
    [
      'Sweat onion and carrot.',
      'Add lentils and stock, simmer 20 min.',
      'Blend partly and serve with bread.',
    ],
    [480, 24, 84, 5],
    'Warm, cheap and rich in iron.'
  ),
  seed(
    20,
    'Pea protein berry smoothie',
    '🫐',
    'post',
    [...E, ...Q, ...S],
    'vegan',
    [],
    ['drink', 'quick'],
    [
      ['pea protein powder', 30, 'g'],
      ['banana', 1, null],
      ['frozen berries', 100, 'g'],
      ['oat drink', 300, 'ml'],
    ],
    ['Blend until smooth.'],
    [380, 28, 56, 5],
    'Dairy-free recovery drink.'
  ),

  // Main meals
  seed(
    21,
    'Chicken tomato pasta',
    '🍝',
    'main',
    [...Q, ...L],
    'omnivore',
    ['gluten'],
    ['pasta', 'italian'],
    [
      ['pasta', 100, 'g'],
      ['chicken breast', 130, 'g'],
      ['tomato passata', 150, 'ml'],
      ['garlic', 1, 'clove'],
      ['olive oil', 1, 'tbsp'],
      ['basil', 4, 'leaves'],
    ],
    [
      'Cook the pasta.',
      'Pan-fry chicken with garlic.',
      'Add passata, simmer 8 min, toss with pasta and basil.',
    ],
    [680, 48, 92, 12],
    'Carb loading with lean protein.'
  ),
  seed(
    22,
    'Baked salmon, potatoes and greens',
    '🐟',
    'main',
    [...E, ...S, ...R],
    'pescatarian',
    ['fish'],
    ['omega-3', 'one-tray'],
    [
      ['salmon fillet', 150, 'g'],
      ['potatoes', 250, 'g'],
      ['green beans', 120, 'g'],
      ['olive oil', 1, 'tbsp'],
      ['lemon', 0.5, null],
    ],
    ['Roast potatoes 20 min at 200 C.', 'Add salmon and beans for 12 min.', 'Finish with lemon.'],
    [640, 40, 52, 28],
    'Omega-3 and steady carbs for easy and strength days.'
  ),
  seed(
    23,
    'Chickpea coconut curry with rice',
    '🍛',
    'main',
    [...E, ...Q, ...L],
    'vegan',
    [],
    ['curry', 'indian', 'one-pot'],
    [
      ['chickpeas', 200, 'g'],
      ['coconut milk', 150, 'ml'],
      ['rice', 80, 'g'],
      ['spinach', 60, 'g'],
      ['curry paste', 1, 'tbsp'],
      ['onion', 1, null],
    ],
    [
      'Soften the onion with curry paste.',
      'Add chickpeas and coconut milk, simmer 15 min.',
      'Stir in spinach, serve on rice.',
    ],
    [720, 24, 98, 25],
    'Plant-based and high in carbs.'
  ),
  seed(
    24,
    'Beef and vegetable noodle stir fry',
    '🥢',
    'main',
    [...S, ...Q],
    'omnivore',
    ['gluten', 'soy'],
    ['stir-fry', 'asian'],
    [
      ['lean beef strips', 150, 'g'],
      ['wheat noodles', 100, 'g'],
      ['bell pepper', 1, null],
      ['broccoli', 100, 'g'],
      ['soy sauce', 2, 'tbsp'],
      ['ginger', 1, 'tsp'],
    ],
    [
      'Cook the noodles.',
      'Stir-fry beef, then vegetables with ginger.',
      'Toss everything with soy sauce.',
    ],
    [650, 46, 70, 20],
    'Iron and protein for lifting days.'
  ),
  seed(
    25,
    'Shrimp quinoa bowl',
    '🍤',
    'main',
    [...E, ...R, ...S],
    'pescatarian',
    ['shellfish'],
    ['bowl', 'light'],
    [
      ['shrimp', 150, 'g'],
      ['quinoa', 70, 'g'],
      ['avocado', 0.5, null],
      ['cherry tomatoes', 8, null],
      ['lime', 1, null],
    ],
    [
      'Cook the quinoa.',
      'Sear the shrimp 2 min per side.',
      'Assemble with avocado, tomatoes and lime.',
    ],
    [560, 40, 54, 19],
    'Light and high in protein for rest and easy days.'
  ),
  seed(
    26,
    'Vegetable lasagna',
    '🧀',
    'main',
    [...L, ...Q],
    'vegetarian',
    ['gluten', 'dairy', 'egg'],
    ['pasta', 'italian', 'batch'],
    [
      ['lasagna sheets', 120, 'g'],
      ['zucchini', 1, null],
      ['tomato sauce', 250, 'ml'],
      ['ricotta', 120, 'g'],
      ['mozzarella', 60, 'g'],
    ],
    [
      'Layer sheets, vegetables, sauce and ricotta.',
      'Top with mozzarella.',
      'Bake 35 min at 190 C.',
    ],
    [720, 36, 88, 25],
    'A big carb-forward dinner the night before a long day.'
  ),
  seed(
    27,
    'Black bean burrito bowl',
    '🫘',
    'main',
    [...E, ...Q, ...S],
    'vegan',
    [],
    ['bowl', 'mexican'],
    [
      ['black beans', 150, 'g'],
      ['rice', 80, 'g'],
      ['corn', 60, 'g'],
      ['avocado', 0.5, null],
      ['salsa', 3, 'tbsp'],
      ['lime', 0.5, null],
    ],
    [
      'Cook the rice.',
      'Warm beans and corn with spices.',
      'Assemble with avocado, salsa and lime.',
    ],
    [680, 24, 105, 18],
    'Fibre-rich and filling.'
  ),
  seed(
    28,
    'Turkey chili with rice',
    '🌶️',
    'main',
    [...S, ...L],
    'omnivore',
    [],
    ['one-pot', 'meal-prep'],
    [
      ['ground turkey', 150, 'g'],
      ['kidney beans', 120, 'g'],
      ['chopped tomatoes', 200, 'g'],
      ['rice', 80, 'g'],
      ['chili powder', 1, 'tsp'],
      ['onion', 1, null],
    ],
    [
      'Brown the turkey with onion.',
      'Add beans, tomatoes and spices, simmer 25 min.',
      'Serve over rice.',
    ],
    [700, 52, 92, 14],
    'High protein, freezes well.'
  ),
  seed(
    29,
    'Tofu miso ramen',
    '🍜',
    'main',
    [...E, ...Q, ...R],
    'vegan',
    ['gluten', 'soy', 'sesame'],
    ['soup', 'japanese'],
    [
      ['ramen noodles', 100, 'g'],
      ['firm tofu', 120, 'g'],
      ['miso paste', 1.5, 'tbsp'],
      ['bok choy', 100, 'g'],
      ['sesame oil', 1, 'tsp'],
      ['vegetable stock', 500, 'ml'],
    ],
    [
      'Heat stock and whisk in miso.',
      'Cook noodles and bok choy.',
      'Serve with tofu and sesame oil.',
    ],
    [560, 28, 78, 15],
    'Comforting and quick.'
  ),
  seed(
    30,
    'Veggie omelette with roast potatoes',
    '🥚',
    'main',
    [...R, ...E, ...S],
    'vegetarian',
    ['egg', 'dairy'],
    ['one-pan', 'brunch'],
    [
      ['eggs', 3, null],
      ['potatoes', 200, 'g'],
      ['bell pepper', 0.5, null],
      ['feta', 30, 'g'],
      ['olive oil', 1, 'tbsp'],
    ],
    [
      'Roast diced potatoes 25 min.',
      'Cook vegetables and eggs into an omelette.',
      'Top with feta.',
    ],
    [600, 33, 48, 29],
    'Simple rest-day brunch.'
  ),
  seed(
    31,
    'Steak with sweet potato and greens',
    '🥩',
    'main',
    [...S],
    'omnivore',
    [],
    ['high-protein', 'iron'],
    [
      ['sirloin steak', 180, 'g'],
      ['sweet potato', 250, 'g'],
      ['asparagus', 120, 'g'],
      ['olive oil', 1, 'tbsp'],
    ],
    [
      'Roast sweet potato wedges 25 min.',
      'Sear the steak 3 min per side and rest.',
      'Grill asparagus and serve.',
    ],
    [690, 55, 55, 28],
    'The big post-lifting dinner.'
  ),
  seed(
    32,
    'White bean and zucchini soup',
    '🥣',
    'main',
    [...R],
    'vegan',
    [],
    ['soup', 'light'],
    [
      ['white beans', 200, 'g'],
      ['zucchini', 2, null],
      ['vegetable stock', 600, 'ml'],
      ['garlic', 2, 'cloves'],
      ['olive oil', 1, 'tbsp'],
    ],
    [
      'Sweat garlic and zucchini.',
      'Add beans and stock, simmer 15 min.',
      'Blend half for a creamy texture.',
    ],
    [380, 19, 52, 10],
    'Light rest day meal.'
  ),
]
