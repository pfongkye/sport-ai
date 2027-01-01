import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis, mockMealLogging, RECIPE_IMAGE_PNG } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

const style = 'nextjs-portal { display: none !important }'
const SHOTS = 'docs/pr-screenshots/nutrition-meal-logging'

async function open(page: Page, context: Parameters<typeof signIn>[0], baseURL: string, project: string, lang = 'en') {
  await signIn(context, baseURL, `e2e-nutrition-logging-${project}-${lang}`)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
}

// Screenshots are committed for one phone and the desktop viewport only.
const shoot = async (page: Page, project: string, name: string) => {
  if (project === 'mobile-360x800') return
  await page.screenshot({ path: `../${SHOTS}/${project}-${name}.png`, style, fullPage: true })
}

test('empty state, then type a meal, edit it, confirm and see intake vs the suggested ranges (no weight)', async ({ page, context, baseURL }, testInfo) => {
  const project = testInfo.project.name
  await open(page, context, baseURL!, project)
  await page.goto('/nutrition')

  const logger = page.getByTestId('meal-logger')
  await expect(logger.getByText('Nothing logged yet')).toBeVisible()
  // No weight: calories have no target, protein and carbs show the g/kg range, and a prompt links to Settings.
  await expect(logger.getByTestId('intake-kcal')).toContainText('0 kcal')
  await expect(logger.getByTestId('intake-carbs')).toContainText('0 g · suggested 6–10 g/kg')
  await expect(logger.getByTestId('intake-protein')).toContainText('0 g · suggested 1.2–2 g/kg')
  await expect(logger.getByTestId('intake-no-weight').getByRole('link', { name: 'Add your weight in Settings' })).toHaveAttribute('href', '/settings#athlete-parameters-title')
  await expect(logger.getByTestId('position-carbs')).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
  await shoot(page, project, 'empty')

  await logger.getByLabel('What did you eat?').fill('150 g cooked rice and an egg')
  await logger.getByRole('button', { name: 'Analyze' }).click()

  const review = page.getByTestId('meal-review')
  await expect(review.getByTestId('meal-item')).toHaveCount(2)
  await expect(review.getByLabel('Food 1', { exact: true })).toHaveValue('cooked rice')
  await shoot(page, project, 'default')

  // The low-confidence egg blocks saving until its amount is confirmed or edited.
  await expect(review.getByTestId('low-confidence')).toHaveCount(1)
  const confirm = review.getByRole('button', { name: 'Confirm and save' })
  await expect(confirm).toBeDisabled()

  // Editing grams rescales the preview; editing counts as confirming the amount.
  await review.getByLabel('Grams, food 2').fill('50')
  await expect(review.getByTestId('low-confidence')).toHaveCount(0)
  await expect(review.getByTestId('meal-total')).toContainText('267 kcal')
  await review.getByLabel('Meal type').selectOption('lunch')
  await expectNoHorizontalOverflow(page)
  await shoot(page, project, 'editing')

  // Adding and removing foods.
  await review.getByRole('button', { name: 'Add a food' }).click()
  await expect(review.getByTestId('meal-item')).toHaveCount(3)
  await review.getByRole('button', { name: 'Remove 3' }).click()
  await expect(review.getByTestId('meal-item')).toHaveCount(2)

  await confirm.click()
  await expect(review).toBeHidden()
  const list = logger.getByTestId('logged-meals')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list).toContainText('Lunch · 267 kcal')
  await expect(logger.getByTestId('intake-kcal')).toContainText('267 kcal')
  await expect(logger.getByTestId('intake-carbs')).toContainText('· suggested 6–10 g/kg')
  await expectNoHorizontalOverflow(page)
  await shoot(page, project, 'logged')

  // Delete returns to the empty state.
  await list.getByRole('button', { name: 'Delete meal: Lunch' }).click()
  await expect(logger.getByText('Nothing logged yet')).toBeVisible()
  await expect(logger.getByTestId('intake-kcal')).toContainText('0 kcal')
})

test('with a weight the logged meal is compared with the gram ranges', async ({ page, context, baseURL }, testInfo) => {
  const project = testInfo.project.name
  await signIn(context, baseURL!, `e2e-nutrition-weight-logging-${project}`)
  await mockBrowserApis(page)
  await mockMealLogging(page, { weightKg: 72, analyzeItems: [{ name: 'cooked rice', grams: 150, confidence: 0.9 }] })
  await page.goto('/nutrition')
  const logger = page.getByTestId('meal-logger')
  // 72 kg: carbs 6–10 g/kg = 432–720 g, protein 1.2–2 g/kg = 86.4–144 g.
  await expect(logger.getByTestId('intake-carbs')).toContainText('0 g · suggested 432–720 g')
  await expect(logger.getByTestId('intake-protein')).toContainText('0 g · suggested 86–144 g')
  await expect(logger.getByTestId('position-carbs')).toHaveText('432 g below the suggested range')
  await expect(logger.getByTestId('intake-no-weight')).toHaveCount(0)
  await logger.getByLabel('What did you eat?').fill('150 g cooked rice')
  await logger.getByRole('button', { name: 'Analyze' }).click()
  const review = page.getByTestId('meal-review')
  await review.getByRole('button', { name: 'Confirm and save' }).click()
  await expect(logger.getByTestId('logged-meals')).toBeVisible()
  await expect(logger.getByTestId('position-carbs')).toContainText('below the suggested range')
  await expectNoHorizontalOverflow(page)
})

test('a photo is downscaled to JPEG and uploaded as multipart', async ({ page, context, baseURL }, testInfo) => {
  await open(page, context, baseURL!, testInfo.project.name)
  await page.goto('/nutrition')
  // Camera input forces the camera on phones; the gallery input must not have capture.
  await expect(page.getByTestId('meal-photo-camera')).toHaveAttribute('capture', 'environment')
  const input = page.getByTestId('meal-photo-gallery')
  await expect(input).not.toHaveAttribute('capture')
  await expect(page.getByRole('button', { name: /Take a photo/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Choose from gallery/ })).toBeVisible()

  const [req] = await Promise.all([
    page.waitForRequest('**/api/nutrition/analyze'),
    input.setInputFiles({ name: 'meal.png', mimeType: 'image/png', buffer: RECIPE_IMAGE_PNG }),
  ])
  expect(req.headers()['content-type']).toContain('multipart/form-data')
  expect(req.postDataBuffer()!.toString('latin1')).toContain('image/jpeg')
  await expect(page.getByTestId('meal-review')).toBeVisible()
})

for (const lang of ['en', 'fr']) {
  test(`photo capture card offers camera and gallery (${lang})`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    await open(page, context, baseURL!, project, lang)
    await page.goto('/nutrition')
    const logger = page.getByTestId('meal-logger')
    const [take, choose] = lang === 'fr' ? ['Prendre une photo', 'Choisir dans la galerie'] : ['Take a photo', 'Choose from gallery']
    await expect(logger.getByRole('button', { name: take })).toBeVisible()
    await expect(logger.getByRole('button', { name: choose })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    if (project === 'mobile-390x844') {
      await logger.screenshot({ path: `../docs/pr-screenshots/nutrition-photo-picker/${project}-${lang}-capture-card.png`, style })
    }
  })
}

test('analysis failure shows the translated server message and keeps the text', async ({ page, context, baseURL }, testInfo) => {
  const project = testInfo.project.name
  await open(page, context, baseURL!, project)
  await mockMealLogging(page, { analyzeStatus: 502 })
  await page.goto('/nutrition')
  await page.getByLabel('What did you eat?').fill('pasta')
  await page.getByRole('button', { name: 'Analyze' }).click()
  await expect(page.getByTestId('meal-error')).toHaveText('Could not analyze the meal')
  await expect(page.getByLabel('What did you eat?')).toHaveValue('pasta')
  await shoot(page, project, 'error')
})

test('unknown foods are flagged, not guessed', async ({ page, context, baseURL }, testInfo) => {
  await open(page, context, baseURL!, testInfo.project.name)
  await mockMealLogging(page, { analyzeItems: [{ name: 'mystery stew', grams: 200, confidence: 0.9 }] })
  await page.goto('/nutrition')
  await page.getByLabel('What did you eat?').fill('mystery stew')
  await page.getByRole('button', { name: 'Analyze' }).click()
  await expect(page.getByTestId('unknown-food')).toBeVisible()
})

test('french: every label is translated and the flow works', async ({ page, context, baseURL }, testInfo) => {
  const project = testInfo.project.name
  await open(page, context, baseURL!, project, 'fr')
  await page.goto('/nutrition')
  const logger = page.getByTestId('meal-logger')
  await expect(logger.getByRole('heading', { name: 'Enregistrer un repas' })).toBeVisible()
  await expect(logger.getByText('Rien d’enregistré pour l’instant')).toBeVisible()
  await logger.getByLabel('Qu’avez-vous mangé ?').fill('150 g de riz cuit')
  await logger.getByRole('button', { name: 'Analyser' }).click()
  const review = page.getByTestId('meal-review')
  await expect(review.getByTestId('low-confidence')).toBeVisible()
  await review.getByRole('button', { name: 'La quantité est bonne' }).click()
  await review.getByLabel('Type de repas').selectOption('dinner')
  await shoot(page, project, 'fr-editing')
  await review.getByRole('button', { name: 'Confirmer et enregistrer' }).click()
  await expect(logger.getByTestId('logged-meals')).toContainText('Dîner')
  await expect(logger.getByTestId('intake-carbs')).toContainText('suggéré 6–10 g/kg')
  await expect(logger.getByTestId('intake-protein')).toContainText('suggéré 1,2–2 g/kg')
  await expectNoHorizontalOverflow(page)
  await shoot(page, project, 'fr-logged')
  const body = await page.locator('body').innerText()
  expect(body).not.toContain('nutrition.log.')
})

// Localized labels: the model names foods in English for matching and returns a label in the athlete's language.
const LABELLED = [
  { name: 'fried noodles', label: 'nouilles sautées', grams: 200, confidence: 0.9 },
  { name: 'pork sausage', label: 'saucisse de porc', grams: 100, confidence: 0.9 },
  { name: 'cordon bleu', label: 'cordon bleu de poulet', grams: 150, confidence: 0.9 },
]
const LABELS_SHOTS = 'docs/pr-screenshots/nutrition-meal-labels'

for (const lang of ['fr', 'en'] as const) {
  test(`${lang}: the item list shows the label, matching stays on the English name`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    await open(page, context, baseURL!, project, lang)
    const items = lang === 'fr' ? LABELLED : LABELLED.map(({ label, ...i }) => (void label, i))
    await mockMealLogging(page, { analyzeItems: items })
    await page.goto('/nutrition')
    const logger = page.getByTestId('meal-logger')
    await logger.getByLabel(lang === 'fr' ? 'Qu’avez-vous mangé ?' : 'What did you eat?').fill('nouilles sautées, saucisse, cordon bleu')
    let saved: { items: Array<{ name: string; label?: string }> } | undefined
    await page.route(/\/api\/nutrition\/log$/, (r) => {
      if (r.request().method() === 'POST') saved = r.request().postDataJSON()
      return r.fallback()
    })
    await logger.getByRole('button', { name: lang === 'fr' ? 'Analyser' : 'Analyze' }).click()
    const review = page.getByTestId('meal-review')
    await expect(review.getByTestId('meal-item')).toHaveCount(3)
    const first = lang === 'fr' ? 'nouilles sautées' : 'fried noodles'
    const food1 = lang === 'fr' ? 'Aliment 1' : 'Food 1'
    await expect(review.getByLabel(food1, { exact: true })).toHaveValue(first)
    await expect(review.getByTestId('unknown-food')).toHaveCount(0)
    await expect(review.getByTestId('meal-total')).toContainText('995 kcal')
    await expectNoHorizontalOverflow(page)
    if (project === 'mobile-390x844') await review.screenshot({ path: `../${LABELS_SHOTS}/${project}-${lang}-items.png`, style })

    // Editing the name drops the label and the typed text is what the server receives.
    await review.getByLabel(food1, { exact: true }).fill('riz cuit')
    await expect(review.getByLabel(food1, { exact: true })).toHaveValue('riz cuit')
    await review.getByLabel(food1, { exact: true }).fill(first)
    await review.getByRole('button', { name: lang === 'fr' ? 'Confirmer et enregistrer' : 'Confirm and save' }).click()
    const list = logger.getByTestId('logged-meals')
    await expect(list).toContainText(lang === 'fr' ? 'saucisse de porc, cordon bleu de poulet' : 'pork sausage, cordon bleu')
    expect(saved?.items[1]).toMatchObject({ name: 'pork sausage' })
    // The edited first item was renamed: it is sent without the old label.
    expect(saved?.items[0].label).toBeUndefined()
    expect(saved?.items[0].name).toBe(first)
    if (lang === 'fr') expect(saved?.items[1].label).toBe('saucisse de porc')
    else expect(saved?.items[1].label).toBeUndefined()
    if (project === 'mobile-390x844') await page.screenshot({ path: `../${LABELS_SHOTS}/${project}-${lang}-logged.png`, style, fullPage: true })
  })
}
