import { test, expect, type Page, type BrowserContext } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// Phase 2 nutrition targets (spec athlete-profile-body-map, Req 3.3-3.6, 9).
// Tokens: `e2e-nutrition-` has a 110 min long run today and no weight. `-weight-` sets profiles.weight_kg to 72.
// `-estimate-` has no weight but height 175 cm, age 35 and male (`-estimate-any-`: no gender). `-ride-` adds a 3 h ride. `-weight-ea-` adds the energy availability inputs (consent, body fat, 7 days of food logs, a run). Each test has its own token per project and language, so none shares state.
const SHOTS = 'docs/pr-screenshots/nutrition-targets'
const style = 'nextjs-portal, nav.fixed { display: none !important }'

type Lang = 'en' | 'fr'
type Mode = 'weight' | 'noweight' | 'estimate' | 'estimateany' | 'ride' | 'ea' | 'eafit' | 'eastrava' | 'eahistory' | 'ealow'

async function open(page: Page, context: BrowserContext, baseURL: string, project: string, lang: Lang, mode: Mode, test_: string) {
  const flags = { weight: 'weight-', noweight: '', estimate: 'estimate-', estimateany: 'estimate-any-', ride: 'weight-ride-', ea: 'weight-ea-', eafit: 'weight-ea-fit-', eastrava: 'weight-ea-strava-', eahistory: 'weight-ea-strava-history-', ealow: 'weight-ea-low-' }[mode]
  await signIn(context, baseURL, `e2e-nutrition-${flags}targets-${test_}-${project}-${lang}`)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/nutrition')
  await expect(page.getByTestId('nutrition-targets')).toBeVisible()
}

// Screenshots are committed for one phone and the desktop viewport.
const shoot = async (page: Page, project: string, lang: Lang, name: string, target?: ReturnType<Page['getByTestId']>) => {
  if (project === 'mobile-390x844') return
  const path = `../${SHOTS}/${project}-${name}-${lang}.png`
  if (target) {
    await target.scrollIntoViewIfNeeded()
    await target.screenshot({ path, style })
  } else {
    await page.screenshot({ path, style, fullPage: true })
  }
}

// Device calories (energy availability with Strava calories as a range). Screenshots: desktop and 360 px phone.
const EA_SHOTS = 'docs/pr-screenshots/ea-device-calories'
const shootEa = async (page: Page, project: string, lang: Lang, name: string, target: ReturnType<Page['getByTestId']>) => {
  if (project === 'mobile-390x844') return
  await target.scrollIntoViewIfNeeded()
  await target.screenshot({ path: `../${EA_SHOTS}/${project}-${name}-${lang}.png`, style })
}

const T = {
  en: {
    est: {
      carbs: 'Suggested: 542–903 g a day (6–10 g/kg)',
      protein: 'Suggested: 108–181 g a day (1.2–2 g/kg)',
      title: 'Grams use an estimated weight',
      body: '90.3 kg: the average for adults in the United States of your height, men aged 30–39 (NHANES 2021–2023). It is not your weight.',
      bodyAny: '90.3–93.4 kg: the average for adults in the United States of your height, aged 30–39, from the women’s to the men’s average (NHANES 2021–2023).',
      inputs: 'weight estimated 90.3 kg (not entered).',
      method: 'mean body mass index of the survey group (29.5 kg/m²) × height squared (1.75 m)',
      source: 'Estimate source: Fryar CD et al. Anthropometric reference data for children and adults: United States, August 2021-August 2023. Vital Health Stat 3. 2025;(50), Table 10.',
    },
    carbs: 'Suggested: 432–720 g a day (6–10 g/kg)',
    protein: 'Suggested: 86–144 g a day (1.2–2 g/kg)',
    carbsKg: 'Suggested: 6–10 g/kg a day',
    proteinKg: 'Suggested: 1.2–2 g/kg a day',
    fat: 'Typical range: 20–35 % of energy',
    slotCarbs: '65–108 g carbs',
    slotCarbsKg: '0.9–1.5 g/kg carbs',
    prompt: 'Add your weight to see grams',
    link: 'Add your weight in Settings',
    how: 'Formula and source',
    estimate: 'Estimate: Daily carbohydrate, protein and fat ranges by training load',
    inputs: 'Inputs: Long day, high training, 1–3 h a day, weight 72 kg.',
    inputsNoWeight: 'weight not set.',
    note: 'General recommendation from published guidelines. It does not replace advice from a registered dietitian, doctor or coach.',
    duringRun: 'Run, 1 h 50 min',
    duringRunText: 'Typical range: 30–60 g of carbohydrate per hour.',
    duringRide: 'Cycle, 3 h',
    duringRideText: 'Up to 90 g of carbohydrate per hour, from several types (glucose and fructose).',
    hydrationDuring: 'drink to keep body weight loss under 2 %. Typical intake is 0.4–0.8 L per hour.',
    hydrationBefore: 'typical range 5–10 ml per kg of body weight.',
    hydrationMl: 'That is 360–720 ml for 72 kg.',
    hydrationNoWeight: 'Add your weight in Settings to see millilitres.',
    hydrationAfter: 'typical range 125–150 % of the fluid lost.',
    limit: 'Do not drink more than you sweat. Over-drinking can cause hyponatraemia',
    sweat: 'Each kilogram lost is about 1 litre of fluid.',
    ea: {
      continuum: 'not at a single threshold',
      range: /between \d+\.\d and \d+\.\d kcal\/kg fat-free mass\/day/,
      position: 'The estimate is between 30 and 45.',
      rangeNote: 'Strava does not say whether its calories include resting energy, so this is shown as a range',
      derivation: 'Strava activities of the last 90 days. Calories that look like a total: 2. Active only: 1. Unclear: 1.',
      notEnough: 'Not enough data yet: a pattern needs at least 5 activities that look like a total or like active only.',
      derivationHistory: 'Strava activities of the last 90 days. Calories that look like a total: 8. Active only: 1. Unclear: 1.',
      mostlyTotal: 'Most of the Strava activities that could be told apart look like totals.',
      method: '2024 Adult Compendium of Physical Activities',
      clinician: 'The lower end of this range is below 30. Talk to a clinician or a dietitian about it.',
    },
  },
  fr: {
    est: {
      carbs: 'Suggéré : 478–796 g par jour (6–10 g/kg)',
      protein: 'Suggéré : 96–159 g par jour (1,2–2 g/kg)',
      title: 'Les grammes utilisent un poids estimé',
      body: '79,6 kg : la moyenne des adultes en France de votre taille, hommes de 18 à 74 ans (ESTEBAN 2015). Ce n’est pas votre poids.',
      bodyAny: '78,7–79,6 kg : la moyenne des adultes en France de votre taille, de 18 à 74 ans, de la moyenne des femmes à celle des hommes (ESTEBAN 2015).',
      inputs: 'poids estimé à 79,6 kg (non renseigné).',
      method: 'indice de masse corporelle moyen du groupe de l’enquête (26 kg/m²) × taille au carré (1,75 m)',
      source: 'Source de l’estimation : Verdot C et al. Corpulence des enfants et des adultes en France métropolitaine en 2015 (étude Esteban). Bull Epidémiol Hebd. 2017;(13):234-41.',
    },
    carbs: 'Suggéré : 432–720 g par jour (6–10 g/kg)',
    protein: 'Suggéré : 86–144 g par jour (1,2–2 g/kg)',
    carbsKg: 'Suggéré : 6–10 g/kg par jour',
    proteinKg: 'Suggéré : 1,2–2 g/kg par jour',
    fat: 'Plage habituelle : 20–35 % de l’énergie',
    slotCarbs: '65–108 g de glucides',
    slotCarbsKg: '0,9–1,5 g/kg de glucides',
    prompt: 'Ajoutez votre poids pour voir les grammes',
    link: 'Ajouter votre poids dans les réglages',
    how: 'Formule et source',
    estimate: 'Estimation : Plages quotidiennes de glucides, protéines et lipides selon la charge d’entraînement',
    inputs: 'Données : Jour long, entraînement soutenu, 1 à 3 h par jour, poids 72 kg.',
    inputsNoWeight: 'poids non renseigné.',
    note: 'Recommandation générale issue de recommandations publiées. Elle ne remplace pas l’avis d’un diététicien, d’un médecin ou d’un coach.',
    duringRun: 'Course, 1 h 50 min',
    duringRunText: 'Plage habituelle : 30 à 60 g de glucides par heure.',
    duringRide: 'Vélo, 3 h',
    duringRideText: 'Jusqu’à 90 g de glucides par heure, de plusieurs types (glucose et fructose).',
    hydrationDuring: 'boire pour limiter la perte de poids corporel à moins de 2 %. Apport habituel : 0,4–0,8 L par heure.',
    hydrationBefore: 'plage habituelle de 5–10 ml par kg de poids corporel.',
    hydrationMl: 'Soit 360–720 ml pour 72 kg.',
    hydrationNoWeight: 'Ajoutez votre poids dans les réglages pour voir les millilitres.',
    hydrationAfter: 'plage habituelle de 125–150 % du liquide perdu.',
    limit: 'Ne buvez pas plus que vous ne transpirez. Boire trop peut provoquer une hyponatrémie',
    sweat: 'Chaque kilogramme perdu correspond à environ 1 litre de liquide.',
    ea: {
      continuum: 'pas à un seuil unique',
      range: /entre \d+,\d et \d+,\d kcal\/kg de masse maigre\/jour/,
      position: 'L’estimation est entre 30 et 45.',
      rangeNote: 'Strava ne précise pas si ses calories incluent l’énergie de repos',
      derivation: 'Activités Strava des 90 derniers jours. Calories qui ressemblent à un total : 2. Énergie active seulement : 1. Peu claires : 1.',
      notEnough: 'Pas encore assez de données : une tendance demande au moins 5 activités qui ressemblent à un total ou à de l’énergie active seulement.',
      derivationHistory: 'Activités Strava des 90 derniers jours. Calories qui ressemblent à un total : 8. Énergie active seulement : 1. Peu claires : 1.',
      mostlyTotal: 'La plupart des activités Strava que l’on peut départager ressemblent à des totaux.',
      method: '2024 Adult Compendium of Physical Activities',
      clinician: 'La borne inférieure de cette plage est sous 30. Parlez-en à un médecin ou à un diététicien.',
    },
  },
} as const

/** The Req 9.2 sentence appears once on the page, after the last computed block and after the EA card. */
async function expectSingleNote(page: Page, note: string) {
  await expect(page.getByText(note)).toHaveCount(1)
  const box = async (id: string) => (await page.getByTestId(id).boundingBox())!
  const noteBox = await box('nutrition-recommendation-note')
  for (const id of ['nutrition-targets', 'during-exercise', 'hydration-guide', 'energy-availability-card']) {
    if ((await page.getByTestId(id).count()) === 0) continue
    const b = await box(id)
    expect(noteBox.y, `note below ${id}`).toBeGreaterThanOrEqual(b.y + b.height - 1)
  }
}

for (const lang of ['en', 'fr'] as const) {
  const s = T[lang]
  test.describe(lang, () => {
    test('with a weight: every target is a range in grams and in g/kg, labelled suggested', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'weight', 'w')
      const targets = page.getByTestId('nutrition-targets')
      await expect(targets.getByTestId('target-carbs')).toContainText(s.carbs)
      await expect(targets.getByTestId('target-protein')).toContainText(s.protein)
      await expect(targets.getByTestId('target-fat')).toContainText(s.fat)
      await expect(targets.getByTestId('no-weight-prompt')).toHaveCount(0)
      // Per-slot carbs range: the main meal is 50% of a long day's 432–720 g, so 216–360 g; pre is 15%.
      await expect(page.getByTestId('slot-range-pre')).toContainText(lang === 'fr' ? '65–108 g de glucides' : '65–108 g carbs')
      await expect(page.getByTestId('slot-range-main')).toContainText(lang === 'fr' ? '216–360 g de glucides' : '216–360 g carbs')
      // No single figure: no calorie target and no "left" count anywhere on the page.
      const text = await page.locator('main').innerText()
      expect(text).not.toMatch(/\bkcal left\b|restant/)
      expect(text).not.toMatch(/your target|you must|votre objectif est|vous devez/i)
      await expectSingleNote(page, s.note)
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'with-weight')
    })

    test('no weight: g/kg ranges and a link to Settings, never grams from a guessed weight', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'noweight', 'n')
      const targets = page.getByTestId('nutrition-targets')
      await expect(targets.getByTestId('target-carbs')).toContainText(s.carbsKg)
      await expect(targets.getByTestId('target-protein')).toContainText(s.proteinKg)
      const prompt = targets.getByTestId('no-weight-prompt')
      await expect(prompt).toContainText(s.prompt)
      await expect(prompt.getByRole('link', { name: s.link })).toHaveAttribute('href', '/settings#athlete-parameters-title')
      await expect(page.getByTestId('slot-range-pre')).toContainText(s.slotCarbsKg)
      // No gram range anywhere in the targets (a number range followed by g but not g/kg), and no planned-picks line.
      expect(await targets.innerText()).not.toMatch(/\d[–-]\d+(?:[.,]\d)?\s*g(?!\/)/)
      await expect(targets).not.toContainText(lang === 'fr' ? 'Recettes du jour' : 'Today’s picks')
      await expect(page.getByTestId('slot-range-main')).not.toContainText(/\d\s*g(?!\/)/)
      await expect(page.getByTestId('hydration-before-ml')).toHaveCount(0)
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'no-weight')
    })

    test('no weight, height, age and sex known: grams from the population estimate, labelled, link to Settings', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'estimate', 'e')
      const targets = page.getByTestId('nutrition-targets')
      await expect(targets.getByTestId('target-carbs')).toContainText(s.est.carbs)
      await expect(targets.getByTestId('target-protein')).toContainText(s.est.protein)
      const est = targets.getByTestId('weight-estimate')
      await expect(est).toContainText(s.est.title)
      await expect(est).toContainText(s.est.body)
      await expect(est.getByRole('link', { name: s.link })).toHaveAttribute('href', '/settings#athlete-parameters-title')
      await expect(targets.getByTestId('no-weight-prompt')).toHaveCount(0)
      // Hydration never uses the estimate.
      await expect(page.getByTestId('hydration-before-ml')).toHaveCount(0)
      await expect(page.getByTestId('hydration-guide')).toContainText(s.hydrationNoWeight)
      await expectSingleNote(page, s.note)
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'estimate', targets)

      await page.getByTestId('targets-source').getByText(s.how).click()
      const body = page.getByTestId('targets-source').locator('div')
      await expect(body).toContainText(s.est.inputs)
      await expect(body.getByTestId('targets-estimate-method')).toContainText(s.est.method)
      await expect(body).toContainText(s.est.source)
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'estimate-source-open', targets)
    })

    test('no gender set: the estimate is the range between the female and male averages', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'estimateany', 'eg')
      const est = page.getByTestId('weight-estimate')
      await expect(est).toContainText(s.est.bodyAny)
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'estimate-any-gender', est)
    })

    test('the formula and source open in a disclosure', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'weight', 's')
      const disclosure = page.getByTestId('targets-source')
      const body = disclosure.locator('div')
      await expect(body).toBeHidden()
      await disclosure.getByText(s.how).click()
      await expect(body).toBeVisible()
      await expect(body).toContainText(s.estimate)
      await expect(body).toContainText(s.inputs)
      await expect(body).toContainText('Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-28')
      await expect(body).toContainText('doi:10.1016/j.jand.2015.12.006')
      // Keyboard: the summary toggles with Enter.
      await disclosure.locator('summary').focus()
      await page.keyboard.press('Enter')
      await expect(body).toBeHidden()
      await page.keyboard.press('Enter')
      await expect(body).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'source-open', page.getByTestId('nutrition-targets'))
    })

    test('no weight: the disclosure says the weight is not set', async ({ page, context, baseURL }, testInfo) => {
      await open(page, context, baseURL!, testInfo.project.name, lang, 'noweight', 'ns')
      const disclosure = page.getByTestId('targets-source')
      await disclosure.getByText(s.how).click()
      await expect(disclosure).toContainText(s.inputsNoWeight)
    })

    test('a long-session day lists carbohydrate per hour for each planned session over 60 minutes', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'ride', 'r')
      const during = page.getByTestId('during-exercise')
      await expect(during.getByTestId('during-session')).toHaveCount(2)
      const run = during.getByTestId('during-session').filter({ hasText: s.duringRun })
      await expect(run).toContainText(s.duringRunText)
      await expect(run).toHaveAttribute('data-band', 'moderate')
      const ride = during.getByTestId('during-session').filter({ hasText: s.duringRide })
      await expect(ride).toContainText(s.duringRideText)
      await expect(ride).toHaveAttribute('data-band', 'high')
      await expect(during).toContainText('ACSM/AND/DC')
      await expect(during).not.toContainText(s.note)
      await expectSingleNote(page, s.note)
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'during-exercise', during)
    })

    test('hydration: typical ranges, millilitres from the weight, sweat-rate method and the over-drinking warning', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'weight', 'h')
      const h = page.getByTestId('hydration-guide')
      await expect(h.getByTestId('hydration-during')).toContainText(s.hydrationDuring)
      await expect(h.getByTestId('hydration-before')).toContainText(s.hydrationBefore)
      await expect(h.getByTestId('hydration-before-ml')).toHaveText(s.hydrationMl)
      await expect(h.getByTestId('hydration-after')).toContainText(s.hydrationAfter)
      await expect(h.getByTestId('hydration-limit')).toContainText(s.limit)
      await expect(h).toContainText(s.sweat)
      await expect(h).toContainText('ACSM/AND/DC')
      await expect(h).not.toContainText(s.note)
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'hydration', h)
    })

    test('energy availability card: value, reference points and the single note below it', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'ea', 'ea')
      const card = page.getByTestId('energy-availability-card')
      await expect(card).toBeVisible()
      await expect(card.getByTestId('energy-availability-value')).toContainText(/\d+(?:[.,]\d)?\s*kcal/)
      await expect(card).toContainText('45')
      await expect(card).toContainText('30')
      await expect(card).not.toContainText(s.note)
      // Under the targets, above the single note.
      const targets = (await page.getByTestId('nutrition-targets').boundingBox())!
      const ea = (await card.boundingBox())!
      expect(ea.y).toBeGreaterThanOrEqual(targets.y + targets.height - 1)
      await expectSingleNote(page, s.note)
      await expectNoHorizontalOverflow(page)
      await shoot(page, project, lang, 'energy-availability', card)
    })

    test('energy availability with FIT calories only is a point value, no Strava text', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'eafit', 'eaf')
      const card = page.getByTestId('energy-availability-card')
      await expect(card).toBeVisible()
      await expect(card.getByTestId('energy-availability-value')).toHaveText(/^\d+(?:[.,]\d)?\s*kcal\/kg/)
      await expect(card.getByTestId('energy-availability-value')).not.toContainText(lang === 'en' ? 'between' : 'entre')
      await expect(card.getByTestId('energy-availability-position')).toHaveAttribute('data-position', 'between_30_45')
      await expect(card).not.toContainText('Strava')
      await expect(card.getByTestId('energy-availability-range-note')).toHaveCount(0)
      await expect(card.getByTestId('energy-availability-source')).toHaveCount(0)
      await expect(card).toContainText(s.ea.continuum)
      await expectNoHorizontalOverflow(page)
      await shootEa(page, project, lang, '1-point-value', card)
    })

    test('energy availability with Strava calories is a range with the derivation summary', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'eastrava', 'eas')
      const card = page.getByTestId('energy-availability-card')
      await expect(card).toBeVisible()
      await expect(card.getByTestId('energy-availability-value')).toContainText(s.ea.range)
      await expect(card.getByTestId('energy-availability-position')).toHaveAttribute('data-position', 'between_30_45')
      await expect(card.getByTestId('energy-availability-position')).toContainText(s.ea.position)
      await expect(card.getByTestId('energy-availability-range-note')).toContainText(s.ea.rangeNote)
      await expect(card.getByTestId('energy-availability-derivation')).toContainText(s.ea.derivation)
      await expect(card.getByTestId('energy-availability-derivation')).toContainText(s.ea.notEnough)
      await expect(card.getByTestId('energy-availability-clinician')).toHaveCount(0)
      await expect(card).toContainText(s.ea.continuum)
      await expect(card.getByTestId('energy-availability-source')).not.toHaveAttribute('open', '')
      await expectSingleNote(page, s.note)
      await expectNoHorizontalOverflow(page)
      await shootEa(page, project, lang, '2-strava-range', card)

      // The method opens with the keyboard-reachable summary and stays inside the viewport.
      const source = card.getByTestId('energy-availability-source')
      await source.locator('summary').click()
      await expect(source).toHaveAttribute('open', '')
      await expect(source).toContainText(s.ea.method)
      await expectNoHorizontalOverflow(page)
      await shootEa(page, project, lang, '3-source-open', source)
    })

    test('energy availability reads 90 days of Strava activities for the total-or-active summary', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'eahistory', 'eah')
      const card = page.getByTestId('energy-availability-card')
      // The older rides change the summary only: the 7-day range stays the one of the four window activities.
      await expect(card.getByTestId('energy-availability-value')).toContainText(s.ea.range)
      await expect(card.getByTestId('energy-availability-position')).toHaveAttribute('data-position', 'between_30_45')
      const d = card.getByTestId('energy-availability-derivation')
      await expect(d).toContainText(s.ea.derivationHistory)
      await expect(d).toContainText(s.ea.mostlyTotal)
      await expectNoHorizontalOverflow(page)
      await shootEa(page, project, lang, '5-history-mostly-total', card)
    })

    test('energy availability range that crosses 30 shows the clinician or dietitian line', async ({ page, context, baseURL }, testInfo) => {
      const project = testInfo.project.name
      await open(page, context, baseURL!, project, lang, 'ealow', 'eal')
      const card = page.getByTestId('energy-availability-card')
      await expect(card.getByTestId('energy-availability-position')).toHaveAttribute('data-position', 'spans_30')
      await expect(card.getByTestId('energy-availability-clinician')).toContainText(s.ea.clinician)
      await expect(card).toContainText(s.ea.continuum)
      await expect(card).not.toContainText(/\b(normal|adequate|healthy|risk|adéquat|risque)\b/i)
      await expectNoHorizontalOverflow(page)
      await shootEa(page, project, lang, '4-clinician-line', card)
    })

    test('energy availability card is absent without the inputs (Req 3.4) and nothing replaces it', async ({ page, context, baseURL }, testInfo) => {
      await open(page, context, baseURL!, testInfo.project.name, lang, 'weight', 'eau')
      await expect(page.getByTestId('energy-availability-card')).toHaveCount(0)
      await expect(page.getByText(s.note)).toHaveCount(1)
      await expectNoHorizontalOverflow(page)
    })

    test('hydration without a weight has no millilitres and links to Settings', async ({ page, context, baseURL }, testInfo) => {
      await open(page, context, baseURL!, testInfo.project.name, lang, 'noweight', 'hn')
      const h = page.getByTestId('hydration-guide')
      await expect(h.getByTestId('hydration-before')).toContainText(s.hydrationBefore)
      await expect(h.getByTestId('hydration-before-ml')).toHaveCount(0)
      await expect(h.getByRole('link', { name: s.hydrationNoWeight })).toHaveAttribute('href', '/settings#athlete-parameters-title')
    })
  })
}
