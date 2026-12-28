import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'
import { EDIT_EMPTY_ID, EDIT_GYM_ID, EDIT_RUN_ID } from './support/fixtures.mjs'

/**
 * Activity title and description: the header shows the title (or the sport name), the notes are the
 * description under it, and the athlete can edit title, description, date, duration and more.
 * The stub remembers PATCHed columns per access token, so every test has its own token.
 */
const SHOTS = 'docs/pr-screenshots/activity-edit'
const style = 'nextjs-portal { display: none !important }'
const LONG_NOTES_START = 'Heavy lower body day'

const shot = (page: Page, info: TestInfo, locale: string, name: string) =>
  page.screenshot({ path: `${SHOTS}/${info.project.name}-${locale}-${name}.png`, style })

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  await signIn(context, baseURL!, `e2e-edit-${testInfo.project.name}-${testInfo.titlePath.join('-').replace(/\W+/g, '-')}`)
  await mockBrowserApis(page)
})

for (const locale of ['en', 'fr'] as const) {
  const L = locale === 'en'
  test.describe(locale, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      if (!L) await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    })

    const gymName = L ? 'Gym' : 'Musculation'
    const editButton = (page: Page) => page.getByTestId('activity-edit-open')
    const field = (page: Page, label: RegExp) => page.getByTestId('activity-edit-form').getByLabel(label)

    test('header shows only the sport, the long notes are the description', async ({ page }, testInfo) => {
      await page.goto(`/activities/${EDIT_GYM_ID}`)
      const h1 = page.getByRole('heading', { level: 1 })
      await expect(h1).toHaveText(gymName)
      await expect(h1).not.toContainText(LONG_NOTES_START)
      await expect(page.getByTestId('activity-description')).toContainText(LONG_NOTES_START)
      await expectNoHorizontalOverflow(page)
      await shot(page, testInfo, locale, '1-default')
    })

    test('edit title, description, date and duration', async ({ page }, testInfo) => {
      await page.goto(`/activities/${EDIT_GYM_ID}`)
      await editButton(page).click()
      const form = page.getByTestId('activity-edit-form')
      await expect(form).toBeVisible()
      await expect(field(page, L ? /^Title/ : /^Titre/)).toHaveValue('')
      await expect(field(page, L ? /^Description/ : /^Description/)).toHaveValue(new RegExp(`^${LONG_NOTES_START}`))

      await field(page, L ? /^Title/ : /^Titre/).fill(L ? 'Leg day' : 'Jambes')
      await field(page, /^Description/).fill(L ? 'Squats felt smooth.\nKnee a bit tight.' : 'Squats fluides.\nGenou un peu tendu.')
      await field(page, /^Date/).fill('2025-06-15')
      await field(page, L ? /^Time/ : /^Heure/).fill('09:15')
      await field(page, L ? /^Duration/ : /^Durée/).fill('75')
      await expectNoHorizontalOverflow(page)
      await shot(page, testInfo, locale, '2-editing')

      const request = page.waitForRequest((r) => r.method() === 'PATCH' && r.url().includes(`/api/activities/${EDIT_GYM_ID}`))
      await form.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      expect((await request).postDataJSON()).toEqual({
        title: L ? 'Leg day' : 'Jambes',
        notes: L ? 'Squats felt smooth.\nKnee a bit tight.' : 'Squats fluides.\nGenou un peu tendu.',
        started_at: '2025-06-15T09:15:00.000Z',
        duration_s: 4500,
      })

      const h1 = page.getByRole('heading', { level: 1 })
      await expect(h1).toHaveText(L ? 'Leg day' : 'Jambes')
      await expect(page.getByTestId('activity-description')).toContainText(L ? 'Knee a bit tight.' : 'Genou un peu tendu.')
      await expect(page.getByText(L ? /Sunday, 15 June 2025/ : /dimanche 15 juin 2025/)).toBeVisible()
      await expect(page.getByText('1:15:00')).toBeVisible()
      await expect(page.getByTestId('activity-edit-form')).toHaveCount(0)
      await shot(page, testInfo, locale, '3-saved')

      // The list shows the title as heading and the description as a truncated second line.
      await page.goto('/activities')
      const row = page.locator(`[data-activity-id="${EDIT_GYM_ID}"]`)
      await expect(row).toContainText(L ? 'Leg day' : 'Jambes')
      await expect(row.getByTestId('activity-row-notes')).toContainText(L ? 'Squats felt smooth.' : 'Squats fluides.')
    })

    test('a failed save keeps the form and shows an error, nothing is lost', async ({ page }, testInfo) => {
      await page.route('**/api/activities/*', (route) =>
        route.request().method() === 'PATCH' ? route.fulfill({ status: 500, json: { error: 'boom' } }) : route.fallback()
      )
      await page.goto(`/activities/${EDIT_GYM_ID}`)
      await editButton(page).click()
      await field(page, L ? /^Title/ : /^Titre/).fill('Kept text')
      await page.getByTestId('activity-edit-form').getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByTestId('activity-edit-form').getByRole('alert')).toBeVisible()
      await expect(field(page, L ? /^Title/ : /^Titre/)).toHaveValue('Kept text')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(gymName)
      await expectNoHorizontalOverflow(page)
      await shot(page, testInfo, locale, '4-error')
    })

    test('an invalid date or number is refused before anything is sent', async ({ page }) => {
      let sent = false
      await page.route('**/api/activities/*', (route) => {
        if (route.request().method() === 'PATCH') sent = true
        return route.fallback()
      })
      await page.goto(`/activities/${EDIT_GYM_ID}`)
      await editButton(page).click()
      await field(page, /^Date/).fill('')
      await page.getByTestId('activity-edit-form').getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByTestId('activity-edit-form').getByRole('alert')).toContainText(L ? 'valid date' : 'date et une heure valides')
      await field(page, /^Date/).fill('2025-06-14')
      await field(page, L ? /^Duration/ : /^Durée/).fill('abc')
      await page.getByTestId('activity-edit-form').getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByTestId('activity-edit-form').getByRole('alert')).toContainText(L ? 'numbers only' : 'uniquement des nombres')
      expect(sent).toBe(false)
    })

    test('an activity without title or notes shows only the sport, and can be filled in', async ({ page }, testInfo) => {
      await page.goto(`/activities/${EDIT_EMPTY_ID}`)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(L ? 'Cycle' : 'Vélo')
      await expect(page.getByTestId('activity-description')).toHaveCount(0)
      await shot(page, testInfo, locale, '5-empty')
      await editButton(page).click()
      await field(page, L ? /^Title/ : /^Titre/).fill('Commute')
      await page.getByTestId('activity-edit-form').getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Commute')
    })

    test('an imported activity cannot change its measured values', async ({ page }, testInfo) => {
      await page.goto(`/activities/${EDIT_RUN_ID}`)
      await editButton(page).click()
      await expect(field(page, /^Date/)).toBeVisible()
      await expect(field(page, L ? /^Duration/ : /^Durée/)).toHaveCount(0)
      await expect(field(page, L ? /^Distance/ : /^Distance/)).toHaveCount(0)
      await shot(page, testInfo, locale, '6-imported')
      await field(page, L ? /^Title/ : /^Titre/).fill('Club run')
      await page.getByTestId('activity-edit-form').getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Club run')
      await expect(page.getByTestId('activity-description')).toContainText('Parc run with the club')
    })
  })
}
