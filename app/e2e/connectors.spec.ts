import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

const style = 'nextjs-portal { display: none !important }'
// Committed PNGs: the phone and the desktop in English, the phone in French.
const SHOT_DIR = '../docs/pr-screenshots/connectors'

async function open(page: Page, baseURL: string, token: string, lang: 'en' | 'fr', path = '/settings/connectors') {
  const context = page.context()
  await signIn(context, baseURL, token)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto(path)
  await page.addStyleTag({ content: style })
}

async function shot(page: Page, project: string, lang: 'en' | 'fr', name: string) {
  const keep = project === 'mobile-390x844' || (project === 'desktop-1280x800' && lang === 'en')
  if (!keep) return
  await page.screenshot({ path: `${SHOT_DIR}/${project}-${lang}-${name}.png`, fullPage: true })
}

const ACTIVITIES = [
  { id: 'g-1', name: 'Morning run', sportType: 'running', startedAt: '2026-05-02T06:30:00.000Z', distanceM: 10200, durationS: 3010, alreadyImported: false, fileUrl: 'https://files/g-1' },
  { id: 'g-2', name: 'Tempo intervals', sportType: 'running', startedAt: '2026-04-30T17:10:00.000Z', distanceM: 8000, durationS: 2400, alreadyImported: true, fileUrl: 'https://files/g-2' },
  { id: 'g-3', name: 'Yoga', sportType: 'other', startedAt: '2026-04-29T07:00:00.000Z', distanceM: 0, durationS: 1800, alreadyImported: false },
]

for (const lang of ['en', 'fr'] as const) {
  test.describe(`Connectors (${lang})`, () => {
    test('Settings links to Connectors and no longer shows Strava', async ({ page, baseURL }) => {
      await open(page, baseURL!, `e2e-conn-link-${lang}`, lang, '/settings')
      const link = page.getByRole('link', { name: lang === 'en' ? /Manage connectors/ : /Gérer les connecteurs/ })
      await expect(link).toBeVisible()
      await expect(page.getByRole('link', { name: /Connect Strava|Connecter Strava/ })).toHaveCount(0)
      await link.click()
      await expect(page).toHaveURL(/\/settings\/connectors$/)
      await expect(page.getByRole('heading', { name: lang === 'en' ? 'Connectors' : 'Connecteurs' })).toBeVisible()
    })

    test('not connected: Garmin can connect, COROS is not set up, Strava is listed', async ({ page, baseURL }, info) => {
      await open(page, baseURL!, `e2e-conn-none-${lang}`, lang)
      const garmin = page.getByTestId('connector-garmin')
      await expect(garmin.getByRole('link', { name: lang === 'en' ? 'Connect Garmin' : 'Connecter Garmin' })).toHaveAttribute(
        'href',
        '/api/integrations/garmin/connect'
      )
      await expect(page.getByTestId('connector-coros-unconfigured')).toContainText(
        lang === 'en' ? 'COROS is not set up on this server yet' : 'COROS n’est pas encore configuré sur ce serveur'
      )
      await expect(page.getByTestId('connector-coros').getByRole('link')).toHaveCount(0)
      await expect(page.getByRole('link', { name: /Strava/ }).first()).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await shot(page, info.project.name, lang, 'default')
    })

    test('callback banner shows once and is removed from the URL', async ({ page, baseURL }, info) => {
      await open(page, baseURL!, `e2e-conn-banner-${lang}`, lang, '/settings/connectors?connector=garmin&status=connected')
      await expect(page.getByTestId('connector-garmin').getByRole('status')).toContainText(
        lang === 'en' ? 'Garmin connected' : 'Garmin connecté'
      )
      await expect(page).not.toHaveURL(/status=/)
      await shot(page, info.project.name, lang, 'banner')
    })

    test('connected Garmin lists activities, imports the selected one, and disconnects', async ({ page, baseURL }, info) => {
      let imported = false
      let importBody: unknown = null
      let disconnected = false
      await open(page, baseURL!, `e2e-conn-garmin-${lang}`, lang, '/settings')
      await page.route('**/api/integrations/garmin/activities*', (r) =>
        r.fulfill({ json: { activities: ACTIVITIES.map((a) => (imported && a.id === 'g-1' ? { ...a, alreadyImported: true } : a)) } })
      )
      await page.route('**/api/integrations/garmin/import', (r) => {
        importBody = r.request().postDataJSON()
        imported = true
        return r.fulfill({ status: 201, json: { imported: 1, skipped: 0, failed: 0, rateLimited: false, details: [] } })
      })
      await page.route('**/api/integrations/garmin/disconnect', (r) => {
        disconnected = true
        return r.fulfill({ json: { disconnected: true } })
      })
      await page.goto('/settings/connectors')
      await page.addStyleTag({ content: style })

      const panel = page.getByTestId('connector-import-garmin')
      await expect(panel.getByText('Morning run')).toBeVisible()
      await expect(panel.getByText(lang === 'en' ? 'No file' : 'Pas de fichier')).toBeVisible()
      await expect(panel.getByText(lang === 'en' ? '3 recent · 1 new' : '3 récentes · 1 nouvelles')).toBeVisible()
      // The imported and the file-less activities cannot be picked.
      await expect(panel.getByRole('checkbox', { name: /Tempo intervals/ })).toBeDisabled()
      await expect(panel.getByRole('checkbox', { name: /Yoga/ })).toBeDisabled()
      await expectNoHorizontalOverflow(page)
      await shot(page, info.project.name, lang, 'connected')

      await panel.getByRole('button', { name: lang === 'en' ? 'Import 1 selected' : 'Importer 1 sélectionnée(s)' }).click()
      await expect(panel.getByRole('status')).toContainText(lang === 'en' ? 'Imported 1, skipped 0 duplicate(s)' : '1 importée(s), 0 doublon(s) ignoré(s)')
      expect(importBody).toEqual({ activityIds: ['g-1'] })
      await shot(page, info.project.name, lang, 'imported')

      await page.getByTestId('connector-garmin').getByRole('button', { name: lang === 'en' ? 'Disconnect' : 'Déconnecter' }).click()
      await expect(page.getByTestId('connector-garmin').getByRole('link', { name: lang === 'en' ? 'Connect Garmin' : 'Connecter Garmin' })).toBeVisible()
      expect(disconnected).toBe(true)
    })

    test('an import error is shown in plain language', async ({ page, baseURL }) => {
      await open(page, baseURL!, `e2e-conn-garmin-err-${lang}`, lang, '/settings')
      await page.route('**/api/integrations/garmin/activities*', (r) =>
        r.fulfill({ status: 401, json: { error: 'Garmin access was revoked or expired. Reconnect Garmin in Settings.' } })
      )
      await page.goto('/settings/connectors')
      await expect(page.getByTestId('connector-import-garmin').getByRole('alert')).toBeVisible()
    })
  })
}
