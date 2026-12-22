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
  /** Display text only, in the athlete's language. Never used for matching; see `sanitizeLabel`. */
  label?: string
}

export interface MealItem {
  /** What the table is matched on (English from the model, or whatever the athlete typed). */
  name: string
  /** Display text in the athlete's language; the UI shows `label ?? name`. Untrusted, sanitized. */
  label?: string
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
  ['beef_lean', ['beef', 'steak', 'ground beef', 'minced beef', 'sirloin', 'sirloin steak', 'ribeye', 'roast beef'], ['boeuf', 'bœuf', 'steak', 'viande hachée', 'steak haché', 'faux-filet', 'entrecôte', 'rumsteck', 'bavette', 'rosbif'], 217, 26, 0, 12, 0],
  ['pork', ['pork', 'pork chop'], ['porc', 'côtelette de porc'], 242, 27, 0, 14, 0],
  ['ham', ['ham', 'cooked ham', 'white ham'], ['jambon', 'jambon blanc', 'jambon de Paris'], 145, 21, 1.5, 6, 0],
  ['bacon', ['bacon'], ['bacon', 'lard', 'lardons'], 541, 37, 1.4, 42, 0],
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
  ['cheese', ['cheese', 'cheddar', 'emmental', 'grated cheese'], ['fromage', 'emmental', 'comté', 'gruyère', 'fromage râpé'], 380, 25, 1.3, 31, 0],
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
  ['pancakes', ['pancakes', 'pancake'], ['pancakes'], 227, 6.4, 28, 9, 1.2],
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

  // --- Second batch: common French and international foods (cooked / ready to eat unless the name says otherwise).
  // Note: plain "pâté" is not listed because it normalizes to the same key as "pâtes" (pasta).
  // Source: typical per-100 g values of the generic food as published in ANSES CIQUAL 2020 and USDA FoodData Central
  // (SR Legacy), rounded; where the two differ the value sits between them. Branded or home-made dishes vary widely,
  // so these are plausible averages, not exact. Checked for plausibility (energy vs macros) in food-composition.test.ts.
  // Pasta, rice and noodles
  ['egg_noodles_cooked', ['egg noodles'], ['nouilles aux oeufs', 'nouilles aux œufs'], 138, 4.5, 25, 2.1, 1.2],
  ['fried_noodles', ['fried noodles', 'fried egg noodles', 'stir fried noodles', 'chow mein'], ['nouilles sautées', 'nouilles frites', 'chow mein'], 175, 5, 25, 6, 1.5],
  ['rice_noodles_cooked', ['rice noodles'], ['nouilles de riz', 'vermicelles de riz'], 108, 0.9, 25, 0.2, 1],
  ['whole_pasta_cooked', ['whole wheat pasta', 'wholemeal pasta'], ['pâtes complètes', 'spaghettis complets'], 124, 5.3, 26, 0.5, 4.5],
  ['gnocchi', ['gnocchi'], ['gnocchi', 'gnocchis'], 130, 3.5, 27, 0.7, 1.5],
  ['lasagna', ['lasagna', 'lasagne'], ['lasagnes', 'lasagne'], 135, 7.5, 13.5, 5.5, 1.2],
  ['spaghetti_bolognese', ['spaghetti bolognese', 'pasta bolognese'], ['spaghetti bolognaise', 'pâtes bolognaise', 'spaghettis bolognaise'], 140, 7, 17, 4.5, 1.5],
  ['bulgur_cooked', ['bulgur'], ['boulgour', 'boulghour'], 83, 3.1, 19, 0.2, 4.5],
  ['polenta_cooked', ['polenta'], ['polenta'], 70, 1.6, 15, 0.4, 1],
  ['white_beans', ['white beans', 'navy beans'], ['haricots blancs', 'flageolets'], 139, 9.7, 25, 0.5, 6.3],
  // Potato dishes
  ['mashed_potatoes', ['mashed potatoes', 'mashed potato'], ['purée', 'purée de pommes de terre'], 105, 2, 16, 3.5, 1.5],
  ['potato_gratin', ['potato gratin', 'gratin dauphinois'], ['gratin dauphinois', 'gratin de pommes de terre'], 130, 3.5, 12, 7.5, 1.3],
  ['potato_sauteed', ['sauteed potatoes', 'roast potatoes', 'roasted potatoes'], ['pommes de terre sautées', 'pommes de terre rôties', 'patates sautées'], 150, 2.5, 22, 6, 2],
  ['tartiflette', ['tartiflette'], ['tartiflette'], 200, 8, 10, 14, 1],
  // Meat, charcuterie, fish
  ['cordon_bleu', ['cordon bleu', 'chicken cordon bleu'], ['cordon bleu', 'cordon bleu de poulet', 'cordon bleu poulet', 'cordon bleu de dinde'], 230, 15, 14, 13, 1],
  ['breaded_chicken', ['breaded chicken', 'chicken schnitzel', 'breaded chicken cutlet'], ['poulet pané', 'escalope panée', 'escalope de poulet panée'], 240, 18, 14, 13, 1],
  ['chicken_nuggets', ['chicken nuggets'], ['nuggets', 'nuggets de poulet'], 260, 15, 17, 15, 1],
  ['chicken_thigh', ['chicken thigh', 'chicken leg'], ['cuisse de poulet', 'pilon de poulet'], 210, 26, 0, 11, 0],
  ['pork_sausage', ['pork sausage', 'sausage', 'sausages'], ['saucisse', 'saucisses', 'saucisse de porc', 'chipolata', 'chipolatas', 'saucisse de Toulouse'], 300, 15, 1.5, 26, 0],
  ['merguez', ['merguez'], ['merguez'], 290, 15, 1, 25, 0],
  ['frankfurter', ['frankfurter', 'hot dog sausage'], ['knack', 'saucisse de Strasbourg', 'saucisse de Francfort'], 270, 11, 3, 24, 0],
  ['dry_sausage', ['salami', 'dry sausage'], ['saucisson', 'saucisson sec', 'salami'], 410, 24, 1.5, 34, 0],
  ['cured_ham', ['cured ham', 'prosciutto', 'serrano ham'], ['jambon cru', 'jambon sec', 'jambon de Bayonne', 'jambon de pays'], 240, 27, 0.3, 14.5, 0],
  ['pate', ['country pate', 'liver pate'], ['pâté de campagne', 'pâté de foie', 'pâté en croûte'], 270, 13, 2, 23, 0.3],
  ['foie_gras', ['foie gras'], ['foie gras'], 462, 11, 4.7, 44, 0],
  ['meatballs', ['meatballs'], ['boulettes de viande', 'boulettes', 'boulettes de boeuf'], 200, 13, 8, 13, 0.5],
  ['beef_stew', ['beef stew', 'beef bourguignon'], ['boeuf bourguignon', 'bourguignon', 'daube'], 140, 15, 3, 7.5, 0.5],
  ['lamb', ['lamb'], ['agneau', 'gigot', "côtelette d'agneau"], 250, 25, 0, 16, 0],
  ['veal', ['veal'], ['veau', 'escalope de veau'], 190, 28, 0, 8, 0],
  ['fish_sticks', ['fish sticks', 'fish fingers', 'breaded fish'], ['bâtonnets de poisson', 'poisson pané', 'fish sticks'], 230, 12, 21, 11, 1],
  ['sardines', ['sardines'], ['sardines', 'sardines à huile'], 208, 25, 0, 11.5, 0],
  ['mackerel', ['mackerel'], ['maquereau'], 205, 19, 0, 14, 0],
  ['smoked_salmon', ['smoked salmon'], ['saumon fumé'], 117, 18, 0, 4.3, 0],
  ['surimi', ['surimi', 'crab sticks'], ['surimi', 'bâtonnets de crabe'], 95, 15, 7, 1, 0],
  ['mussels', ['mussels'], ['moules'], 172, 24, 7.4, 4.5, 0],
  ['sushi', ['sushi', 'maki'], ['sushi', 'sushis', 'makis'], 145, 5, 28, 1, 0.7],
  // Dairy and cheese
  ['camembert', ['camembert'], ['camembert'], 300, 20, 0.5, 24, 0],
  ['brie', ['brie'], ['brie'], 334, 21, 0.5, 28, 0],
  ['goat_cheese', ['goat cheese'], ['fromage de chèvre', 'chèvre', 'bûche de chèvre'], 270, 18, 1, 21.5, 0],
  ['parmesan', ['parmesan'], ['parmesan'], 431, 38, 4, 29, 0],
  ['feta', ['feta'], ['feta'], 264, 14, 4, 21, 0],
  ['raclette_cheese', ['raclette cheese', 'raclette'], ['fromage à raclette', 'raclette'], 330, 22, 0.5, 27, 0],
  ['fromage_blanc', ['fromage blanc', 'quark'], ['fromage blanc', 'faisselle'], 75, 8, 4, 3, 0],
  ['cottage_cheese', ['cottage cheese'], ['cottage cheese'], 98, 11, 3.4, 4.3, 0],
  ['cream_cheese', ['cream cheese'], ['fromage frais à tartiner', 'fromage à tartiner'], 342, 6, 4, 34, 0],
  ['cream', ['cream', 'heavy cream', 'creme fraiche'], ['crème', 'crème fraîche', 'crème liquide', 'crème épaisse', 'crème fleurette'], 292, 2.2, 2.8, 30, 0],
  ['fruit_yogurt', ['fruit yogurt', 'flavoured yogurt'], ['yaourt aux fruits', 'yaourt sucré', 'yaourt aromatisé'], 95, 3.5, 15.5, 2, 0],
  ['dessert_cream', ['custard dessert', 'chocolate pudding', 'pudding'], ['crème dessert', 'flan', 'crème au chocolat'], 115, 3.5, 19, 2.8, 0.2],
  // Bread, bakery, breakfast
  ['bread_sandwich', ['sandwich bread', 'sliced bread'], ['pain de mie', 'pain de mie complet'], 275, 8, 50, 4.5, 2.5],
  ['bagel', ['bagel'], ['bagel'], 250, 10, 49, 1.5, 2.2],
  ['wrap', ['wrap', 'tortilla', 'flour tortilla'], ['wrap', 'tortilla', 'galette de blé'], 300, 8, 50, 7.5, 3],
  ['rusk', ['rusk', 'melba toast'], ['biscotte', 'biscottes'], 405, 11, 72, 8, 3.5],
  ['brioche', ['brioche'], ['brioche'], 375, 8, 50, 16, 2],
  ['pain_au_chocolat', ['pain au chocolat', 'chocolate croissant'], ['pain au chocolat', 'chocolatine'], 410, 7.5, 45, 22, 2.5],
  ['crepe', ['crepe', 'crepes', 'french crepe'], ['crêpe', 'crêpes', 'crêpe nature', 'crêpe sucrée'], 220, 6.5, 30, 8, 1],
  ['waffle', ['waffle', 'waffles'], ['gaufre', 'gaufres'], 290, 8, 33, 14, 1.6],
  ['doughnut', ['doughnut', 'donut'], ['beignet', 'donut'], 450, 5, 51, 25, 1.7],
  ['apple_tart', ['apple pie', 'apple tart'], ['tarte aux pommes', 'tarte'], 240, 2, 35, 10.5, 1.5],
  ['quiche', ['quiche', 'quiche lorraine'], ['quiche', 'quiche lorraine'], 255, 10, 17, 16, 0.8],
  ['croque_monsieur', ['croque monsieur', 'grilled ham and cheese'], ['croque-monsieur', 'croque monsieur', 'croque madame'], 280, 14, 24, 14, 1.5],
  ['hot_dog', ['hot dog', 'hotdog'], ['hot-dog', 'hot dog'], 247, 10, 18, 15, 0.8],
  ['kebab', ['kebab', 'doner kebab'], ['kebab', 'sandwich kebab', 'döner', 'doner'], 210, 12, 20, 9, 1.5],
  ['rice_cakes', ['rice cakes', 'rice cake'], ['galettes de riz', 'galette de riz'], 387, 8, 81, 2.8, 4],
  ['muesli', ['muesli'], ['muesli', 'müesli'], 360, 10, 65, 6, 7],
  ['chocolate_cereal', ['chocolate cereal', 'chocolate cereals'], ['céréales chocolatées'], 380, 8, 76, 5, 5],
  // Sweet things, spreads, sauces
  ['nutella', ['nutella', 'chocolate hazelnut spread'], ['nutella', 'pâte à tartiner', 'pâte à tartiner chocolat noisette'], 539, 6.3, 57.5, 30.9, 0],
  ['milk_chocolate', ['milk chocolate'], ['chocolat au lait'], 535, 7.6, 59, 30, 3.4],
  ['candy', ['candy', 'sweets', 'gummy bears'], ['bonbons', 'bonbon', 'confiserie'], 345, 4, 80, 0.2, 0],
  ['sorbet', ['sorbet'], ['sorbet'], 130, 0.3, 32, 0.1, 0.8],
  ['apple_compote', ['applesauce', 'apple compote'], ['compote', 'compote de pommes'], 65, 0.3, 16, 0.1, 1.2],
  ['margarine', ['margarine'], ['margarine'], 717, 0.2, 0.7, 80, 0],
  ['vinaigrette', ['vinaigrette', 'salad dressing'], ['vinaigrette', 'sauce salade'], 445, 0.2, 3, 48, 0],
  ['bechamel', ['bechamel', 'white sauce'], ['béchamel', 'sauce blanche'], 105, 3.5, 8, 6.5, 0.3],
  ['tomato_sauce', ['tomato sauce', 'marinara'], ['sauce tomate', 'coulis de tomate'], 50, 1.5, 8, 1.5, 1.5],
  ['pesto', ['pesto'], ['pesto'], 450, 5, 5, 45, 2],
  ['mustard', ['mustard'], ['moutarde'], 65, 4, 6, 3.5, 3.5],
  ['soy_sauce', ['soy sauce'], ['sauce soja'], 53, 8, 4.9, 0.6, 0.8],
  ['hummus', ['hummus', 'houmous'], ['houmous', 'hummus'], 166, 8, 14, 10, 6],
  // Snacks, nuts and dried fruit
  ['potato_chips', ['potato chips', 'crisps', 'chips'], ['chips'], 536, 7, 53, 34, 4.4],
  ['popcorn', ['popcorn'], ['pop corn', 'popcorn'], 387, 13, 78, 4.5, 14.5],
  ['cashews', ['cashews'], ['noix de cajou'], 574, 15, 33, 46, 3],
  ['hazelnuts', ['hazelnuts'], ['noisettes'], 628, 15, 17, 61, 9.7],
  ['pistachios', ['pistachios'], ['pistaches'], 560, 20, 28, 45, 10],
  ['peanuts', ['peanuts'], ['cacahuètes', 'cacahuetes'], 585, 24, 21, 50, 8],
  ['dried_apricots', ['dried apricots'], ['abricots secs'], 241, 3.4, 63, 0.5, 7.3],
  ['olives', ['olives'], ['olives'], 145, 1, 3.8, 15, 3.3],
  ['gherkins', ['gherkins', 'pickles'], ['cornichons'], 12, 0.5, 2, 0.2, 1],
  // Fruit
  ['pear', ['pear'], ['poire'], 57, 0.4, 15, 0.1, 3.1],
  ['peach', ['peach', 'nectarine'], ['pêche', 'nectarine'], 39, 0.9, 10, 0.3, 1.5],
  ['kiwi', ['kiwi'], ['kiwi'], 61, 1.1, 15, 0.5, 3],
  ['pineapple', ['pineapple'], ['ananas'], 50, 0.5, 13, 0.1, 1.4],
  ['watermelon', ['watermelon'], ['pastèque'], 30, 0.6, 7.6, 0.2, 0.4],
  ['melon', ['melon', 'cantaloupe'], ['melon'], 34, 0.8, 8.2, 0.2, 0.9],
  ['cherries', ['cherries'], ['cerises'], 63, 1, 16, 0.2, 2.1],
  ['mango', ['mango'], ['mangue'], 60, 0.8, 15, 0.4, 1.6],
  ['mandarin', ['mandarin', 'clementine', 'tangerine'], ['mandarine', 'clémentine'], 53, 0.8, 13, 0.3, 1.8],
  ['raspberries', ['raspberries'], ['framboises'], 52, 1.2, 12, 0.7, 6.5],
  ['plum', ['plum'], ['prune', 'prunes'], 46, 0.7, 11, 0.3, 1.4],
  ['grapefruit', ['grapefruit'], ['pamplemousse'], 42, 0.8, 11, 0.1, 1.6],
  ['fruit_salad', ['fruit salad'], ['salade de fruits'], 50, 0.6, 13, 0.1, 1.2],
  // Vegetables
  ['cauliflower', ['cauliflower'], ['chou-fleur'], 25, 1.9, 5, 0.3, 2],
  ['bell_pepper', ['bell pepper', 'pepper'], ['poivron', 'poivrons'], 31, 1, 6, 0.3, 2.1],
  ['onion', ['onion'], ['oignon', 'oignons'], 40, 1.1, 9.3, 0.1, 1.7],
  ['eggplant', ['eggplant', 'aubergine'], ['aubergine'], 25, 1, 6, 0.2, 3],
  ['cabbage', ['cabbage'], ['chou'], 25, 1.3, 5.8, 0.1, 2.5],
  ['leek', ['leek'], ['poireau', 'poireaux'], 31, 1.5, 7.3, 0.3, 1.8],
  ['peas', ['peas', 'green peas'], ['petits pois'], 81, 5.4, 14, 0.4, 5.7],
  ['beetroot', ['beetroot', 'beet'], ['betterave', 'betteraves'], 43, 1.6, 9.6, 0.2, 2.8],
  ['asparagus', ['asparagus'], ['asperges'], 22, 2.4, 4.1, 0.2, 2.1],
  ['ratatouille', ['ratatouille'], ['ratatouille'], 55, 1, 5, 3.5, 2],
  ['mixed_vegetables', ['mixed vegetables', 'vegetables'], ['légumes', 'poêlée de légumes', 'légumes variés'], 45, 2, 7, 1, 2.5],
  // Drinks
  ['diet_soda', ['diet soda', 'diet cola', 'zero soda'], ['coca zéro', 'soda zéro', 'soda light', 'boisson light'], 0, 0, 0, 0, 0],
  ['lemonade', ['lemonade'], ['limonade'], 40, 0, 10, 0, 0],
  ['iced_tea', ['iced tea', 'ice tea'], ['thé glacé', 'ice tea'], 30, 0, 7.5, 0, 0],
  ['energy_drink', ['energy drink'], ['boisson énergisante'], 45, 0, 11, 0, 0],
  ['apple_juice', ['apple juice'], ['jus de pomme'], 46, 0.1, 11, 0.1, 0.2],
  ['smoothie', ['smoothie'], ['smoothie'], 60, 0.8, 14, 0.3, 1],
  ['hot_chocolate', ['hot chocolate'], ['chocolat chaud'], 77, 3.2, 11, 2.2, 0.5],
  ['milky_coffee', ['cappuccino', 'latte', 'coffee with milk'], ['cappuccino', 'café au lait', 'café crème'], 45, 2.2, 3.6, 2.4, 0],
  ['sparkling_water', ['sparkling water'], ['eau gazeuse', 'eau pétillante'], 0, 0, 0, 0, 0],
  ['champagne', ['champagne', 'sparkling wine'], ['champagne', 'crémant'], 76, 0.3, 1.6, 0, 0],
  ['spirits', ['spirits', 'whisky', 'vodka'], ['whisky', 'vodka', 'alcool fort'], 231, 0, 0, 0, 0],
  ['whey_protein', ['whey protein', 'protein powder'], ['whey', 'protéine en poudre', 'poudre de protéines'], 390, 78, 8, 6, 0],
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

export const MAX_LABEL_CHARS = 80

/**
 * A display label from a model or a client: control and format characters removed, spaces collapsed,
 * cut to 80 characters. Returns undefined when nothing is left. React escapes it on render, and it is
 * never used for lookups or macros.
 */
export function sanitizeLabel(label: unknown): string | undefined {
  if (typeof label !== 'string') return undefined
  const clean = label
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL_CHARS)
    .trim()
  return clean || undefined
}

/** English names of the table, one per food (the first alias), for the model prompt. */
export const FOOD_PROMPT_NAMES: string[] = ROWS.map((r) => r[1][0])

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
  const label = sanitizeLabel(item.label)
  const shown = label ? { label } : {}
  if (!food) return { name, ...shown, grams, confidence, food_id: null, macros: null, matched: false }
  return { name, ...shown, grams, confidence, food_id: food.id, macros: scale(food.per100g, grams), matched: true }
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
