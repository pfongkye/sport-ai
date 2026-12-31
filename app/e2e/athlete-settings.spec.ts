import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Athlete parameters section of /settings. The real routes run (/api/athlete/consent, /api/athlete/metrics,
 * /api/profile/gender) against the stub Supabase, which keeps consents, metrics and the profile per token
 * (`e2e-athlete-` tokens, see stub-supabase.mjs). Each test has its own token, so parallel projects do not clash.
 *
 * The profile has a date of birth 40 years and one day ago: the Tanaka estimate is 180 bpm.
 */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = 'e2e-screenshots/athlete-settings'
const SHOT_PROJECTS = ['mobile-360x800', 'desktop-1280x800']

type Lang = 'en' | 'fr'
const TXT = {
  en: {
    section: 'Athlete parameters',
    grant: 'I agree to store my health data',
    active: 'You agreed on',
    withdraw: 'Withdraw consent',
    withdrawTitle: 'Withdraw consent to store health data?',
    withdrawConfirm: 'Withdraw and delete these values',
    cancel: 'Cancel',
    needsConsent: 'needs your consent to store health data',
    save: /^Save/,
    saved: 'Saved.',
    outOfBounds: 'outside the allowed range',
    range: 'Allowed range: 25 to 120 bpm.',
    devTitle: 'Please check this value',
    previous: 'Previous value: 60 bpm',
    estimate: 'Estimate from the formula: 180 bpm',
    newValue: 'New value: 80 bpm',
    change: 'Change: 33.3%',
    confirm: 'Yes, it is correct',
    edit: 'Edit',
    useObserved: 'Use this value',
    unknown: 'Current: unknown',
    zones: 'Heart rate zones (estimate)',
    zoneConvention: 'is a common coaching convention',
    karvonen: 'Karvonen (heart rate reserve)',
    recommendation: 'General recommendation from published guidelines',
    other: 'Other',
    constantNone: 'Show a range with both constants',
    constantMale: 'Use the male constant',
    genderSaved: 'Gender saved.',
    aiGrant: 'I agree to share health summaries with the AI provider',
    aiWithdraw: 'Withdraw sharing consent',
    sourceMedical: 'Medical test',
    sourceObserved: 'From your activities',
    sourceEntered: 'Entered by you',
    estimateLabel: 'Estimate: Tanaka',
    estimateFull: 'Estimate: Tanaka 2001: 208 − 0.7 × age',
  },
  fr: {
    section: 'Paramètres de l’athlète',
    grant: 'J’accepte la conservation de mes données de santé',
    active: 'Vous avez accepté le',
    withdraw: 'Retirer mon consentement',
    withdrawTitle: 'Retirer le consentement à la conservation des données de santé ?',
    withdrawConfirm: 'Retirer et supprimer ces valeurs',
    cancel: 'Annuler',
    needsConsent: 'nécessite votre consentement à la conservation des données de santé',
    save: /^Enregistrer/,
    saved: 'Enregistré.',
    outOfBounds: 'hors de la plage autorisée',
    range: 'Plage autorisée : de 25 à 120 bpm.',
    devTitle: 'Vérifiez cette valeur',
    previous: 'Valeur précédente : 60 bpm',
    estimate: 'Estimation de la formule : 180 bpm',
    newValue: 'Nouvelle valeur : 80 bpm',
    change: 'Variation : 33,3 %',
    confirm: 'Oui, elle est correcte',
    edit: 'Modifier',
    useObserved: 'Utiliser cette valeur',
    unknown: 'Actuel : inconnu',
    zones: 'Zones de fréquence cardiaque (estimation)',
    zoneConvention: 'est une convention courante',
    karvonen: 'Karvonen (réserve de fréquence cardiaque)',
    recommendation: 'Recommandation générale issue de recommandations publiées',
    other: 'Autre',
    constantNone: 'Afficher une plage avec les deux constantes',
    constantMale: 'Utiliser la constante masculine',
    genderSaved: 'Genre enregistré.',
    aiGrant: 'J’accepte de partager des résumés de santé avec le fournisseur d’IA',
    aiWithdraw: 'Retirer le consentement au partage',
    sourceMedical: 'Test médical',
    sourceObserved: 'Depuis vos activités',
    sourceEntered: 'Saisi par vous',
    estimateLabel: 'Estimation : Tanaka',
    estimateFull: 'Estimation : Tanaka 2001 : 208 − 0,7 × âge',
  },
} as const

async function open(page: Page, info: TestInfo, lang: Lang, scenario: string) {
  const baseURL = info.project.use.baseURL!
  const token = `e2e-athlete-${info.project.name}-${scenario}-${lang}-${info.retry}-${info.repeatEachIndex}`
  const context = page.context()
  await signIn(context, baseURL, token)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/settings')
  await page.addStyleTag({ content: style })
  const section = page.getByTestId('athlete-parameters')
  await expect(section).toBeVisible()
  return section
}

/** Saves a value through the form (not the API) and waits for the saved status. */
async function saveMetric(page: Page, lang: Lang, metric: string, value: string, source?: 'medical_test') {
  const item = page.getByTestId(`metric-${metric}`)
  await item.locator(`#athlete-${metric}`).fill(value)
  if (source) await item.locator(`#athlete-${metric}-source`).selectOption(source)
  await item.getByRole('button', { name: TXT[lang].save }).click()
}

/** Grants a consent through the real route with the page's session cookie. */
async function grant(page: Page, kind: 'health_data' | 'ai_share') {
  const res = await page.request.post('/api/athlete/consent', { data: { kind, action: 'grant' } })
  expect(res.status()).toBe(200)
  await page.reload()
  await page.addStyleTag({ content: style })
}

async function shot(page: Page, info: TestInfo, lang: Lang, name: string, target?: ReturnType<Page['getByTestId']>) {
  if (!SHOT_PROJECTS.includes(info.project.name)) return
  await (target ?? page.getByTestId('athlete-parameters')).scrollIntoViewIfNeeded()
  if (target) await target.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: `${SHOT_DIR}/${info.project.name}-${lang}-${name}.png` })
}

for (const lang of ['en', 'fr'] as const) {
  const L = TXT[lang]
  test.describe(`Athlete parameters settings (${lang})`, () => {
    test('without consent the health inputs are disabled, then consent enables them', async ({ page }, info) => {
      const section = await open(page, info, lang, 'consent')
      await expect(section.getByRole('heading', { name: L.section })).toBeVisible()
      await expectNoHorizontalOverflow(page)

      for (const m of ['resting_hr', 'max_hr', 'body_fat_pct']) {
        await expect(page.locator(`#athlete-${m}`)).toBeDisabled()
        await expect(page.getByTestId(`metric-${m}`)).toContainText(L.needsConsent)
      }
      await expect(page.locator('#athlete-weight_kg')).toBeEnabled()
      await expect(page.getByTestId('current-resting_hr')).toHaveText(L.unknown)
      // Max HR has no stored value: the Tanaka estimate from the date of birth is shown as an estimate.
      await expect(page.getByTestId('current-max_hr')).toContainText('180')
      await expect(page.getByTestId('current-max_hr')).toContainText(L.estimateLabel)
      await shot(page, info, lang, '1-default-no-consent', page.getByTestId('athlete-consent'))
      await shot(page, info, lang, '1b-max-hr-estimate', page.getByTestId('metric-max_hr'))
      // The formula name is translated too (French: decimal comma, space before the colon).
      await expect(page.getByTestId('current-max_hr')).toContainText(L.estimateFull)

      // Two separate consents, each with its own text and button.
      await expect(page.getByTestId('consent-health_data').getByRole('button', { name: L.grant })).toBeVisible()
      await expect(page.getByTestId('consent-ai_share').getByRole('button', { name: L.aiGrant })).toBeVisible()

      await page.getByRole('button', { name: L.grant }).click()
      await expect(page.getByTestId('consent-health_data')).toContainText(L.active)
      await expect(page.locator('#athlete-resting_hr')).toBeEnabled()
      // The AI consent is a separate choice and stays ungranted.
      await expect(page.getByTestId('consent-ai_share').getByRole('button', { name: L.aiGrant })).toBeVisible()
      await expectNoHorizontalOverflow(page)
    })

    test('saves metrics with their source, shows the zones and the note', async ({ page }, info) => {
      await open(page, info, lang, 'save')
      await grant(page, 'health_data')

      await saveMetric(page, lang, 'weight_kg', '70,5')
      await expect(page.getByTestId('current-weight_kg')).toContainText('70')
      await expect(page.getByTestId('message-weight_kg')).toHaveText(L.saved)
      await expect(page.getByTestId('current-weight_kg')).toContainText(L.sourceEntered)

      await page.locator('#athlete-resting_hr').fill('55')
      await shot(page, info, lang, '3-editing', page.getByTestId('metric-resting_hr'))
      await saveMetric(page, lang, 'resting_hr', '55', 'medical_test')
      await expect(page.getByTestId('current-resting_hr')).toContainText('55')
      await expect(page.getByTestId('current-resting_hr')).toContainText(L.sourceMedical)

      await saveMetric(page, lang, 'max_hr', '185')
      await expect(page.getByTestId('current-max_hr')).toContainText('185')
      await expect(page.getByTestId('current-max_hr')).not.toContainText(L.estimateLabel)
      await saveMetric(page, lang, 'body_fat_pct', '18')
      await expect(page.getByTestId('current-body_fat_pct')).toContainText('18')
      await shot(page, info, lang, '2-consent-granted-with-values', page.getByTestId('athlete-metrics'))

      // Zones: Karvonen with rest 55 and max 185: zone 1 = 55 + 0.5 × 130 = 120 to 55 + 0.6 × 130 = 133.
      const zones = page.getByTestId('hr-zones')
      await expect(zones).toContainText(L.zones)
      await expect(zones).toContainText(L.karvonen)
      await expect(zones.getByRole('row').nth(1)).toContainText('120')
      await expect(zones.getByRole('row').nth(1)).toContainText('133')
      await expect(zones.getByRole('row')).toHaveCount(6)
      await expect(zones).toContainText(L.zoneConvention)
      await expect(zones).toContainText(L.recommendation)
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '7-hr-zones', zones)

      // The values survive a reload (stored, not only in the page).
      await page.reload()
      await expect(page.getByTestId('current-resting_hr')).toContainText('55')
    })

    test('shows the bounds message for an out-of-bounds value', async ({ page }, info) => {
      await open(page, info, lang, 'bounds')
      await grant(page, 'health_data')
      await saveMetric(page, lang, 'resting_hr', '300')
      const alert = page.getByTestId('message-resting_hr')
      await expect(alert).toContainText(L.outOfBounds)
      await expect(alert).toContainText(L.range)
      await expect(page.getByTestId('current-resting_hr')).toHaveText(L.unknown)
      await expect(page.getByTestId('deviation-dialog')).toHaveCount(0)
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '5-error-out-of-bounds', page.getByTestId('metric-resting_hr'))
    })

    test('asks to confirm a change of 10% or more, with the previous, new and percent values', async ({ page }, info) => {
      await open(page, info, lang, 'deviation')
      await grant(page, 'health_data')

      // Reference is the formula value when nothing is stored: 150 vs 180 is 16.7%.
      await saveMetric(page, lang, 'max_hr', '150')
      const dialog = page.getByTestId('deviation-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText(L.estimate)
      await dialog.getByRole('button', { name: L.edit }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByTestId('current-max_hr')).toContainText('180')

      await saveMetric(page, lang, 'resting_hr', '60')
      await expect(page.getByTestId('current-resting_hr')).toContainText('60')
      await expect(page.getByTestId('deviation-dialog')).toHaveCount(0)

      await saveMetric(page, lang, 'resting_hr', '80')
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText(L.devTitle)
      await expect(dialog).toContainText(L.previous)
      await expect(dialog).toContainText(L.newValue)
      await expect(dialog).toContainText(L.change)
      await expect(dialog).toHaveAttribute('aria-modal', 'true')
      await shot(page, info, lang, '4-deviation-dialog')
      // Focus starts on the safe choice and stays inside the dialog.
      const edit = dialog.getByRole('button', { name: L.edit })
      const confirm = dialog.getByRole('button', { name: L.confirm })
      await expect(edit).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(confirm).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(edit).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(confirm).toBeFocused()
      await expectNoHorizontalOverflow(page)

      // Escape is "Edit": nothing is stored.
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(page.getByTestId('current-resting_hr')).toContainText('60')

      // Resent with confirmedDeviation: true.
      await page.locator('#athlete-resting_hr').fill('80')
      const request = page.waitForRequest((r) => r.url().endsWith('/api/athlete/metrics') && r.method() === 'POST' && !!r.postDataJSON().confirmedDeviation)
      await page.getByTestId('metric-resting_hr').getByRole('button', { name: L.save }).click()
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: L.confirm }).click()
      expect((await request).postDataJSON()).toMatchObject({ metric: 'resting_hr', value: 80, confirmedDeviation: true })
      await expect(page.getByTestId('current-resting_hr')).toContainText('80')
      await expect(dialog).toHaveCount(0)
    })

    test('offers the highest observed max HR and stores it with the activity source', async ({ page }, info) => {
      await open(page, info, lang, 'observed')
      await expect(page.getByTestId('observed-max-hr')).toContainText('192')
      await expect(page.getByTestId('observed-max-hr').getByRole('button', { name: L.useObserved })).toBeDisabled()
      await grant(page, 'health_data')

      const request = page.waitForRequest((r) => r.url().endsWith('/api/athlete/metrics') && r.method() === 'POST')
      await page.getByTestId('observed-max-hr').getByRole('button', { name: L.useObserved }).click()
      expect((await request).postDataJSON()).toMatchObject({ metric: 'max_hr', value: 192, source: 'activity_observed' })
      await expect(page.getByTestId('current-max_hr')).toContainText('192')
      await expect(page.getByTestId('current-max_hr')).toContainText(L.sourceObserved)
      await expect(page.getByTestId('observed-max-hr')).toHaveCount(0)
      await expectNoHorizontalOverflow(page)
    })

    test('saves gender Other with a calculation constant; a constant needs Other or not specified', async ({ page }, info) => {
      await open(page, info, lang, 'gender')
      const gender = page.locator('#athlete-gender')
      const constant = page.locator('#athlete-calc-constant')
      await expect(gender).toHaveValue('')
      await expect(constant).toBeDisabled()

      await gender.selectOption('female')
      await expect(constant).toBeDisabled()
      await gender.selectOption('other')
      await expect(constant).toBeEnabled()
      await constant.selectOption('male')
      await expect(page.getByTestId('athlete-gender')).toContainText(L.constantMale)
      await page.getByTestId('athlete-gender').getByRole('button').click()
      await expect(page.getByTestId('athlete-gender').getByRole('status')).toHaveText(L.genderSaved)
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '8-gender-other-constant', page.getByTestId('athlete-gender'))

      await page.reload()
      await expect(page.locator('#athlete-gender')).toHaveValue('other')
      await expect(page.locator('#athlete-calc-constant')).toHaveValue('male')

      // Back to female: the constant is cleared and disabled.
      await page.locator('#athlete-gender').selectOption('female')
      await expect(page.locator('#athlete-calc-constant')).toBeDisabled()
      await expect(page.locator('#athlete-calc-constant')).toHaveValue('')
      await page.getByTestId('athlete-gender').getByRole('button').click()
      await expect(page.getByTestId('athlete-gender').getByRole('status')).toHaveText(L.genderSaved)
      await page.reload()
      await expect(page.locator('#athlete-gender')).toHaveValue('female')
      await expect(page.locator('#athlete-calc-constant')).toHaveValue('')
    })

    test('withdrawing health consent asks first, then deletes the HR, body fat and weight values', async ({ page }, info) => {
      await open(page, info, lang, 'withdraw')
      await grant(page, 'health_data')
      await grant(page, 'ai_share')
      await saveMetric(page, lang, 'weight_kg', '70')
      await expect(page.getByTestId('current-weight_kg')).toContainText('70')
      await saveMetric(page, lang, 'resting_hr', '55')
      await expect(page.getByTestId('current-resting_hr')).toContainText('55')

      const dialog = page.getByTestId('withdraw-dialog')
      await page.getByTestId('consent-health_data').getByRole('button', { name: L.withdraw }).click()
      await expect(dialog).toBeVisible()
      await expect(dialog).toContainText(L.withdrawTitle)
      await expect(dialog.getByRole('button', { name: L.cancel })).toBeFocused()
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '6-withdraw-dialog')

      // Cancel changes nothing.
      await dialog.getByRole('button', { name: L.cancel }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByTestId('current-resting_hr')).toContainText('55')

      await page.getByTestId('consent-health_data').getByRole('button', { name: L.withdraw }).click()
      await dialog.getByRole('button', { name: L.withdrawConfirm }).click()
      await expect(page.getByTestId('consent-health_data').getByRole('button', { name: L.grant })).toBeVisible()
      await expect(page.getByTestId('current-resting_hr')).toHaveText(L.unknown)
      await expect(page.locator('#athlete-resting_hr')).toBeDisabled()
      // Weight history is deleted too (decision of 31 Dec 2026); weight can still be entered without consent.
      await expect(page.getByTestId('current-weight_kg')).toHaveText(L.unknown)
      await expect(page.locator('#athlete-weight_kg')).toBeEnabled()
      // The AI consent is independent: still active.
      await expect(page.getByTestId('consent-ai_share').getByRole('button', { name: L.aiWithdraw })).toBeVisible()

      // Withdrawing the AI consent only withdraws (no values were deleted).
      await page.getByTestId('consent-ai_share').getByRole('button', { name: L.aiWithdraw }).click()
      await dialog.getByRole('button').last().click()
      await expect(page.getByTestId('consent-ai_share').getByRole('button', { name: L.aiGrant })).toBeVisible()
      await expect(page.getByTestId('current-weight_kg')).toHaveText(L.unknown)
    })
  })
}
