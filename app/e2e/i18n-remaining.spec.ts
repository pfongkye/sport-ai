import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// French rendering of the screens translated in the "remaining UI" pass: routes, nutrition,
// onboarding, Strava (settings and import panel), add-by-voice panel, page titles and API errors.
// Every test uses its own access token because the stub remembers user_settings.language per token.
const tokenFor = (project: string, title: string, prefix = 'e2e-plan-fr') =>
  `${prefix}-${project}-${title.replace(/\W+/g, '-')}`
const style = 'nextjs-portal { display: none !important }'

async function setFrench(page: Page) {
  await page.goto('/settings')
  // Wait for hydration: a select changed before React attaches its handler just snaps back.
  await page.waitForLoadState('networkidle')
  await page.getByLabel('Language', { exact: true }).selectOption('fr')
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
}

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  if (testInfo.title.startsWith('onboarding')) return
  await signIn(context, baseURL!, tokenFor(testInfo.project.name, testInfo.title))
  await mockBrowserApis(page)
})

test('French: routes page, suggestion result and title', async ({ page }, testInfo) => {
  await setFrench(page)
  await page.goto('/routes')
  await expect(page).toHaveTitle('Parcours — SportAI')
  await expect(page.getByRole('heading', { name: 'Parcours', level: 1 })).toBeVisible()
  await expect(page.getByText('Obtenez un parcours de course en boucle', { exact: false })).toBeVisible()
  await expect(page.getByText('Terrain', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Proposer un parcours' })).toBeVisible()
  await expect(page.getByText('Domicile', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Suggest a route')).toHaveCount(0)

  await page.waitForLoadState('networkidle')
  await page.getByRole('radio', { name: 'Un lieu' }).click()
  await page.getByPlaceholder('ex. : Jardin du Luxembourg, Paris').fill('Bordeaux')
  await page.getByRole('button', { name: 'Proposer un parcours' }).click()
  await expect(page.getByText('Dénivelé positif (est.)')).toBeVisible()
  // Decimal comma in the distance, never the English point.
  await expect(page.getByText(/10,1\d? km/).first()).toBeVisible()
  await expectNoHorizontalOverflow(page)
  const dir = `e2e-screenshots/${testInfo.project.name}`
  await page.screenshot({ path: `${dir}/i18n-fr-routes.png`, style })
  await page.screenshot({ path: `${dir}/i18n-fr-routes-full.png`, style, fullPage: true })
})

test('French: nutrition page and title', async ({ page }, testInfo) => {
  await setFrench(page)
  await page.goto('/nutrition')
  await expect(page).toHaveTitle('Nutrition — SportAI')
  await expect(page.getByText('Des recettes adaptées à l’entraînement du jour.')).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Favoris' })).toBeVisible()
  await expect(page.getByText(/coming in phase 4/i)).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/i18n-fr-nutrition.png`, style })
})

test('French: settings shows the connectors link and home section, Connecteurs page shows Strava', async ({ page }, testInfo) => {
  await setFrench(page)
  await page.goto('/settings')
  await expect(page).toHaveTitle('Réglages — SportAI')
  await expect(page.getByRole('link', { name: /Gérer les connecteurs/ })).toBeVisible()
  await expect(page.getByText('Connecter Strava')).toHaveCount(0)
  await expect(page.getByText('Utilisé comme départ par défaut', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Enregistrer le domicile' })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  const dir = `e2e-screenshots/${testInfo.project.name}`
  await page.screenshot({ path: `${dir}/i18n-fr-settings.png`, style, fullPage: true })

  await page.goto('/settings/connectors')
  await expect(page).toHaveTitle('Connecteurs — SportAI')
  await expect(page.getByRole('button', { name: 'Connecter Strava' }).or(page.getByRole('link', { name: 'Connecter Strava' }))).toBeVisible()
  await expect(page.getByText('Importez vos activités depuis Strava', { exact: false })).toBeVisible()
  await expect(page.getByText('Connect Strava')).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `${dir}/i18n-fr-settings-strava.png`, style, fullPage: true })
})

test('French: activities add-by-voice panel and Strava import panel', async ({ page }, testInfo) => {
  await setFrench(page)
  await page.goto('/activities')
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Ajouter à la voix ou au texte' }).click()
  await expect(page.getByText('Décrivez votre activité')).toBeVisible()
  await expect(page.getByPlaceholder('ex. : 10 km ce matin à 5:14/km, FC 139')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Analyser l’activité' })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  const dir = `e2e-screenshots/${testInfo.project.name}`
  await page.screenshot({ path: `${dir}/i18n-fr-add-by-voice.png`, style })

  await page.getByRole('button', { name: 'Fermer' }).click()
  await page.getByRole('button', { name: /Strava/ }).first().click()
  await expect(page.getByText('Chargement de vos activités Strava…').or(page.getByText('Aucune activité récente sur Strava.')).or(page.getByText('Strava n’est pas encore connecté', { exact: false }))).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `${dir}/i18n-fr-strava-import.png`, style })
})

test('French: API errors come back in the saved language, status and shape unchanged', async ({ page }) => {
  await setFrench(page)
  const res = await page.request.post('/api/activities/parse', { data: { text: '   ' } })
  expect(res.status()).toBe(400)
  expect(await res.json()).toEqual({ error: 'Aucun texte fourni' })

  const home = await page.request.patch('/api/profile/home-location', { data: { home_lat: 120, home_lng: 2 } })
  expect(home.status()).toBe(400)
  expect(await home.json()).toEqual({ error: 'La latitude doit être comprise entre -90 et 90' })
})

test('onboarding (French browser): form and title are translated', async ({ browser, baseURL }, testInfo) => {
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, locale: 'fr-FR' })
  await signIn(ctx, baseURL!, tokenFor(testInfo.project.name, testInfo.title, 'e2e-new'))
  const page = await ctx.newPage()
  await page.goto('/onboarding')
  await expect(page).toHaveTitle(/^Configurez votre profil — SportAI/)
  await expect(page.getByRole('heading', { name: 'Configurez votre profil', level: 1 })).toBeVisible()
  await expect(page.getByLabel('Votre nom')).toBeVisible()
  await expect(page.getByLabel('Poids (kg)')).toBeVisible()
  await expect(page.getByText('Sports pratiqués')).toBeVisible()
  await expect(page.getByText('Course à pied')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Suivant' })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  const dir = `e2e-screenshots/${testInfo.project.name}`
  await page.screenshot({ path: `${dir}/i18n-fr-onboarding-1.png`, style })

  // Step 2.
  await page.getByLabel('Votre nom').fill('Alex')
  await page.getByRole('button', { name: 'Suivant' }).click()
  await expect(page.getByLabel('Objectif principal')).toBeVisible()
  await expect(page.getByText('Jours d’entraînement')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Retour' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Commencer' })).toBeVisible()
  await page.screenshot({ path: `${dir}/i18n-fr-onboarding-2.png`, style, fullPage: true })
  await ctx.close()
})

// A raw API error (English, technical) must never reach a French user. The UI maps the HTTP status
// to a plain French message instead.
const FAILURES = [
  { status: 401, raw: 'Unauthorized', friendly: 'Votre session a expiré. Veuillez vous reconnecter.' },
  { status: 500, raw: 'Internal server error: db timeout', friendly: 'Un problème est survenu de notre côté. Réessayez dans un instant.' },
  { status: 429, raw: 'Rate limit exceeded', friendly: 'Trop de demandes. Patientez un instant puis réessayez.' },
] as const

for (const f of FAILURES) {
  test(`French: ${f.status} from the route suggester shows a friendly message`, async ({ page }) => {
    await setFrench(page)
    await page.route('**/api/routes/suggest', (r) =>
      r.fulfill({ status: f.status, json: { error: f.raw } })
    )
    await page.goto('/routes')
    await page.waitForLoadState('networkidle')
    await page.getByRole('radio', { name: 'Un lieu' }).click()
    await page.getByPlaceholder('ex. : Jardin du Luxembourg, Paris').fill('Bordeaux')
    await page.getByRole('button', { name: 'Proposer un parcours' }).click()
    await expect(page.getByText(f.friendly)).toBeVisible()
    await expect(page.getByText(f.raw)).toHaveCount(0)
    await expect(page.getByText(/HTTP|Error \d+/)).toHaveCount(0)
  })
}
