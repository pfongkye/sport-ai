/**
 * French content of the global seed recipes, keyed by seed id. Ingredients keep the order of
 * seed-recipes.ts; quantities are language-neutral and stay on `recipes`, so only the name and
 * the unit text are translated. Steps keep the same count.
 * The INSERT block in supabase/migrations/023_recipe_translations.sql is generated from this
 * list (see seed-sql.ts); seed-sql.test.ts fails when they drift.
 * Regenerate with: UPDATE_SEED_SQL=1 npx vitest run src/lib/nutrition/seed-sql.test.ts
 */
export interface SeedTranslation {
  recipeId: string
  locale: string
  title: string
  description: string
  ingredients: Array<{ name: string; unit: string | null }>
  steps: string[]
}

type Ing = [name: string, unit: string | null]

/** English unit text to its French form (only units that differ). */
export const FR_UNITS: Record<string, string> = {
  tbsp: 'c. à s.',
  tsp: 'c. à c.',
  slices: 'tranches',
  pinch: 'pincée',
  clove: 'gousse',
  cloves: 'gousses',
  leaves: 'feuilles',
}

function fr(n: number, title: string, description: string, ings: Ing[], steps: string[]): SeedTranslation {
  return {
    recipeId: `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    locale: 'fr',
    title,
    description,
    ingredients: ings.map(([name, unit]) => ({ name, unit })),
    steps,
  }
}

export const SEED_TRANSLATIONS_FR: SeedTranslation[] = [
  fr(1, 'Pancakes banane avoine', "Pancakes légers et riches en glucides, à manger 2 heures avant une séance.",
    [['flocons d\'avoine', 'g'], ['banane', null], ['œuf', null], ['lait', 'ml'], ['sirop d\'érable', 'c. à s.']],
    ['Mixer l\'avoine, la banane, l\'œuf et le lait.', 'Cuire de petits pancakes 2 min de chaque côté.', 'Napper de sirop d\'érable.']),
  fr(2, 'Galettes de riz, érable et banane', 'Faciles à digérer, des glucides rapides 60 à 90 minutes avant.',
    [['galettes de riz', null], ['banane', null], ['sirop d\'érable', 'c. à s.'], ['sel', 'pincée']],
    ['Couper la banane en rondelles sur les galettes de riz.', 'Napper de sirop d\'érable et ajouter une pincée de sel.']),
  fr(3, 'Overnight oats aux fruits rouges', 'À préparer la veille pour une séance tôt le matin.',
    [['flocons d\'avoine', 'g'], ['boisson à l\'avoine', 'ml'], ['fruits rouges', 'g'], ['sirop d\'érable', 'c. à s.'], ['graines de chia', 'c. à s.']],
    ['Mélanger l\'avoine, la boisson à l\'avoine et le chia dans un bocal.', 'Réfrigérer toute la nuit.', 'Garnir de fruits rouges et de sirop d\'érable.']),
  fr(4, 'Tartines confiture et beurre de cacahuète', 'Le classique avant une sortie running, avec un peu de protéines.',
    [['pain blanc', 'tranches'], ['beurre de cacahuète', 'c. à s.'], ['confiture de fraises', 'c. à s.']],
    ['Faire griller le pain.', 'Tartiner de beurre de cacahuète puis de confiture.']),
  fr(5, 'Yaourt grec, miel et granola', 'Protéines et glucides, prêt en deux minutes.',
    [['yaourt grec', 'g'], ['granola', 'g'], ['miel', 'c. à s.'], ['myrtilles', 'g']],
    ['Verser le yaourt dans un bol.', 'Garnir de granola, de myrtilles et de miel.']),
  fr(6, 'Bouchées énergie dattes et avoine', 'Gardez-en une réserve au frais pour vos séances.',
    [['dattes', 'g'], ['flocons d\'avoine', 'g'], ['purée d\'amande', 'c. à s.'], ['cacao en poudre', 'c. à s.']],
    ['Mixer les dattes, l\'avoine, la purée d\'amande et le cacao.', 'Former 8 boulettes.', 'Réfrigérer 30 min.']),
  fr(7, 'Bagel à la confiture', 'Riche en glucides et pauvre en lipides pour les séances intenses.',
    [['bagel nature', null], ['confiture', 'c. à s.'], ['banane', null]],
    ['Faire griller le bagel.', 'Tartiner de confiture et manger avec la banane.']),
  fr(8, 'Riz au lait crémeux', 'Doux pour l\'estomac, idéal trois heures avant un long effort.',
    [['riz blanc', 'g'], ['lait', 'ml'], ['sucre', 'c. à s.'], ['extrait de vanille', 'c. à c.'], ['cannelle', 'pincée']],
    ['Laisser mijoter le riz dans le lait 20 min en remuant.', 'Sucrer et ajouter la vanille et la cannelle.']),
  fr(9, 'Barres riz et dattes', 'Des glucides faciles à emporter pour les sorties vélo et les longues courses.',
    [['riz gluant', 'g'], ['dattes', 'g'], ['sirop d\'érable', 'c. à s.'], ['sel marin', 'pincée']],
    ['Écraser le riz cuit avec les dattes hachées, le sirop et le sel.', 'Tasser dans un moule, réfrigérer et couper en 6 barres.']),
  fr(10, 'Banane et pommes de terre salées', 'Une alternative aux gels, avec de vrais aliments, sur le vélo.',
    [['pommes de terre grenaille', 'g'], ['sel marin', 'pincée'], ['banane', null]],
    ['Cuire les pommes de terre à l\'eau jusqu\'à ce qu\'elles soient tendres et les saler.', 'Emporter avec la banane.']),
  fr(11, 'Boisson érable et citron', 'Glucides simples et sodium dans une gourde.',
    [['eau', 'ml'], ['sirop d\'érable', 'c. à s.'], ['jus de citron', 'c. à s.'], ['sel marin', 'pincée']],
    ['Remuer jusqu\'à dissolution complète.', 'Boire par petites gorgées pendant l\'heure.']),
  fr(12, 'Bouchées de patate douce à l\'érable', 'Sucrées et salées, faciles à manger en mouvement.',
    [['patate douce', 'g'], ['sirop d\'érable', 'c. à s.'], ['sel marin', 'pincée']],
    ['Rôtir les dés 25 min à 200 °C.', 'Mélanger avec le sirop d\'érable et le sel.']),
  fr(13, 'Smoothie de récupération chocolat banane', 'La boisson de récupération classique, avec 3 parts de glucides pour 1 de protéines.',
    [['lait', 'ml'], ['banane', null], ['cacao en poudre', 'c. à s.'], ['yaourt grec', 'g'], ['miel', 'c. à s.']],
    ['Tout mixer jusqu\'à obtenir une texture lisse.']),
  fr(14, 'Bol de riz au thon', 'Protéines et glucides rapides après un entraînement intense.',
    [['riz cuit', 'g'], ['thon', 'g'], ['concombre', null], ['sauce soja', 'c. à s.'], ['graines de sésame', 'c. à c.']],
    ['Réchauffer le riz.', 'Garnir de thon et de concombre en rondelles.', 'Ajouter la sauce soja et le sésame.']),
  fr(15, 'Œufs brouillés sur toast', 'Des protéines complètes avec des glucides rapides.',
    [['œufs', null], ['pain', 'tranches'], ['beurre', 'c. à c.'], ['tomates cerises', null]],
    ['Brouiller doucement les œufs dans le beurre.', 'Servir sur les toasts avec les tomates.']),
  fr(16, 'Bol poulet et riz', 'Un repas de récupération fiable, facile à préparer en lots.',
    [['blanc de poulet', 'g'], ['riz cuit', 'g'], ['brocoli', 'g'], ['huile d\'olive', 'c. à c.'], ['citron', null]],
    ['Faire revenir le poulet émincé dans l\'huile.', 'Cuire le brocoli à la vapeur.', 'Servir sur le riz avec le citron.']),
  fr(17, 'Wrap au tofu brouillé', 'Un apport en protéines végétales dans un wrap rapide.',
    [['tofu ferme', 'g'], ['tortilla', null], ['épinards', 'g'], ['curcuma', 'c. à c.'], ['huile d\'olive', 'c. à c.']],
    ['Émietter le tofu dans l\'huile chaude avec le curcuma.', 'Ajouter les épinards jusqu\'à ce qu\'ils tombent.', 'Rouler dans la tortilla.']),
  fr(18, 'Bol fromage blanc et fruits rouges', 'Caséine à digestion lente, idéal aussi avant le coucher.',
    [['fromage blanc', 'g'], ['fruits rouges', 'g'], ['miel', 'c. à c.'], ['flocons d\'avoine', 'g']],
    ['Verser le fromage blanc dans un bol.', 'Garnir de fruits rouges, d\'avoine et de miel.']),
  fr(19, 'Soupe de lentilles et pain', 'Chaude, économique et riche en fer.',
    [['lentilles corail', 'g'], ['carotte', null], ['oignon', null], ['bouillon de légumes', 'ml'], ['pain', 'tranches']],
    ['Faire suer l\'oignon et la carotte.', 'Ajouter les lentilles et le bouillon, laisser mijoter 20 min.', 'Mixer en partie et servir avec le pain.']),
  fr(20, 'Smoothie protéiné aux fruits rouges', 'Une boisson de récupération sans produits laitiers.',
    [['protéines de pois en poudre', 'g'], ['banane', null], ['fruits rouges surgelés', 'g'], ['boisson à l\'avoine', 'ml']],
    ['Mixer jusqu\'à obtenir une texture lisse.']),
  fr(21, 'Pâtes au poulet et à la tomate', 'Charge en glucides avec des protéines maigres.',
    [['pâtes', 'g'], ['blanc de poulet', 'g'], ['coulis de tomate', 'ml'], ['ail', 'gousse'], ['huile d\'olive', 'c. à s.'], ['basilic', 'feuilles']],
    ['Cuire les pâtes.', 'Faire revenir le poulet avec l\'ail.', 'Ajouter le coulis, laisser mijoter 8 min, mélanger avec les pâtes et le basilic.']),
  fr(22, 'Saumon au four, pommes de terre et légumes verts', 'Oméga-3 et glucides réguliers pour les jours faciles et de musculation.',
    [['filet de saumon', 'g'], ['pommes de terre', 'g'], ['haricots verts', 'g'], ['huile d\'olive', 'c. à s.'], ['citron', null]],
    ['Rôtir les pommes de terre 20 min à 200 °C.', 'Ajouter le saumon et les haricots pour 12 min.', 'Terminer avec le citron.']),
  fr(23, 'Curry de pois chiches au lait de coco et riz', 'Végétal et riche en glucides.',
    [['pois chiches', 'g'], ['lait de coco', 'ml'], ['riz', 'g'], ['épinards', 'g'], ['pâte de curry', 'c. à s.'], ['oignon', null]],
    ['Faire fondre l\'oignon avec la pâte de curry.', 'Ajouter les pois chiches et le lait de coco, laisser mijoter 15 min.', 'Incorporer les épinards et servir sur le riz.']),
  fr(24, 'Nouilles sautées au bœuf et aux légumes', 'Fer et protéines pour les jours de musculation.',
    [['lamelles de bœuf maigre', 'g'], ['nouilles de blé', 'g'], ['poivron', null], ['brocoli', 'g'], ['sauce soja', 'c. à s.'], ['gingembre', 'c. à c.']],
    ['Cuire les nouilles.', 'Faire sauter le bœuf, puis les légumes avec le gingembre.', 'Tout mélanger avec la sauce soja.']),
  fr(25, 'Bol de quinoa aux crevettes', 'Léger et riche en protéines pour les jours de repos et les jours faciles.',
    [['crevettes', 'g'], ['quinoa', 'g'], ['avocat', null], ['tomates cerises', null], ['citron vert', null]],
    ['Cuire le quinoa.', 'Saisir les crevettes 2 min de chaque côté.', 'Assembler avec l\'avocat, les tomates et le citron vert.']),
  fr(26, 'Lasagnes aux légumes', 'Un grand dîner riche en glucides la veille d\'une longue journée.',
    [['feuilles de lasagne', 'g'], ['courgette', null], ['sauce tomate', 'ml'], ['ricotta', 'g'], ['mozzarella', 'g']],
    ['Alterner feuilles, légumes, sauce et ricotta.', 'Couvrir de mozzarella.', 'Cuire 35 min à 190 °C.']),
  fr(27, 'Bol burrito aux haricots noirs', 'Riche en fibres et rassasiant.',
    [['haricots noirs', 'g'], ['riz', 'g'], ['maïs', 'g'], ['avocat', null], ['salsa', 'c. à s.'], ['citron vert', null]],
    ['Cuire le riz.', 'Réchauffer les haricots et le maïs avec des épices.', 'Assembler avec l\'avocat, la salsa et le citron vert.']),
  fr(28, 'Chili à la dinde et riz', 'Riche en protéines, se congèle bien.',
    [['dinde hachée', 'g'], ['haricots rouges', 'g'], ['tomates concassées', 'g'], ['riz', 'g'], ['piment en poudre', 'c. à c.'], ['oignon', null]],
    ['Faire dorer la dinde avec l\'oignon.', 'Ajouter les haricots, les tomates et les épices, laisser mijoter 25 min.', 'Servir sur le riz.']),
  fr(29, 'Ramen au tofu et au miso', 'Réconfortant et rapide.',
    [['nouilles ramen', 'g'], ['tofu ferme', 'g'], ['pâte de miso', 'c. à s.'], ['pak-choï', 'g'], ['huile de sésame', 'c. à c.'], ['bouillon de légumes', 'ml']],
    ['Chauffer le bouillon et y délayer le miso.', 'Cuire les nouilles et le pak-choï.', 'Servir avec le tofu et l\'huile de sésame.']),
  fr(30, 'Omelette aux légumes et pommes de terre rôties', 'Un brunch simple pour les jours de repos.',
    [['œufs', null], ['pommes de terre', 'g'], ['poivron', null], ['feta', 'g'], ['huile d\'olive', 'c. à s.']],
    ['Rôtir les pommes de terre en dés 25 min.', 'Cuire les légumes et les œufs en omelette.', 'Garnir de feta.']),
  fr(31, 'Steak, patate douce et légumes verts', 'Le grand dîner après la musculation.',
    [['steak d\'aloyau', 'g'], ['patate douce', 'g'], ['asperges', 'g'], ['huile d\'olive', 'c. à s.']],
    ['Rôtir les quartiers de patate douce 25 min.', 'Saisir le steak 3 min de chaque côté et le laisser reposer.', 'Griller les asperges et servir.']),
  fr(32, 'Soupe de haricots blancs et courgettes', 'Un repas léger pour les jours de repos.',
    [['haricots blancs', 'g'], ['courgettes', null], ['bouillon de légumes', 'ml'], ['ail', 'gousses'], ['huile d\'olive', 'c. à s.']],
    ['Faire suer l\'ail et les courgettes.', 'Ajouter les haricots et le bouillon, laisser mijoter 15 min.', 'Mixer la moitié pour une texture onctueuse.']),
]
