import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Edit an upcoming planned session: sport, title and description. The race day fixture is always
 * upcoming (the plan ends in about nine weeks), unlike the sessions of the current week.
 */
const SHOTS = 'docs/pr-screenshots/edit-planned-session'
const style = 'nextjs-portal { display: none !important }'
const RACE = '00000000-0000-4000-8000-000000000305'
const COMPLETED = '00000000-0000-4000-8000-000000000301'

/** The calendar shows one week at a time: page forward to the week of the race day. */
async function goToLastWeek(page: Page) {
  const next = page.getByRole('button', { name: /Next week|Semaine suivante/ })
  for (let i = 0; i < 20 && (await next.isEnabled()); i++) await next.click()
}

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  // One stub state per project and test: the stub remembers edits per access token.
  await signIn(context, baseURL!, `e2e-plan-edit-${testInfo.project.name}-${testInfo.titlePath.join("-").replace(/\W+/g, "-")}`)
  await mockBrowserApis(page)
})

for (const locale of ['en', 'fr'] as const) {
  const L = locale === 'en'
  test.describe(locale, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      if (!L) await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    })

    test('edit the sport, title and description of an upcoming session', async ({ page }, testInfo) => {
      const project = testInfo.project.name
      await page.goto('/plan')
      await page.waitForLoadState('networkidle')
      await goToLastWeek(page)
      const race = page.getByRole('article', { name: /race|compétition/i }).last()
      await race.scrollIntoViewIfNeeded()
      await expect(race).toContainText('Race day: 10 km')
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-1-card.png`, style })

      // Open the form: it starts with what the card shows.
      await race.getByRole('button', { name: L ? /^Edit/ : /^Modifier/ }).click()
      const form = race.getByRole('form')
      await expect(form).toBeVisible()
      await expect(form.getByLabel(L ? 'Description' : 'Description')).toHaveValue(/Race day: 10 km/)
      await expect(form.getByLabel(L ? 'Sport' : 'Sport')).toHaveValue('run')
      await expectNoHorizontalOverflow(page)
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-2-form.png`, style })

      // Saving without a change is refused on the client.
      await form.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(form.getByRole('alert')).toContainText(L ? 'Change at least one field.' : 'Modifiez au moins un champ.')

      // Change the sport, the title and the description.
      await form.getByLabel('Sport').selectOption('football')
      await form.getByLabel(L ? 'Title' : 'Titre').fill('Five-a-side with the club')
      await form.getByLabel('Description').fill('Friendly match, 2 x 30 min. Warm up well.')
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-3-filled.png`, style })
      const request = page.waitForRequest((r) => r.url().includes(`/api/plan/sessions/${RACE}`) && r.method() === 'PATCH')
      await form.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      expect((await request).postDataJSON()).toEqual({
        sportType: 'football',
        title: 'Five-a-side with the club',
        description: 'Friendly match, 2 x 30 min. Warm up well.',
      })

      // The card shows the new values after the refresh, and they survive a reload.
      const edited = page.getByRole('article', { name: /Five-a-side with the club/ })
      await expect(edited).toBeVisible()
      await expect(edited).toContainText('⚽')
      await expect(edited).toContainText('Friendly match, 2 x 30 min.')
      await expect(page.getByRole('status').filter({ hasText: L ? /updated\./ : /mis à jour\./ })).toHaveCount(1)
      await edited.scrollIntoViewIfNeeded()
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-4-saved.png`, style })
      await page.reload()
      await page.waitForLoadState('networkidle')
      await goToLastWeek(page)
      await expect(page.getByRole('article', { name: /Five-a-side with the club/ })).toContainText('Friendly match')

      // Clearing the title falls back to the sport name; Cancel leaves everything as it was.
      const card = page.getByRole('article', { name: /Five-a-side with the club/ })
      await card.getByRole('button', { name: L ? /^Edit/ : /^Modifier/ }).click()
      await card.getByLabel(L ? 'Title' : 'Titre').fill('')
      await card.getByRole('button', { name: L ? 'Cancel' : 'Annuler' }).click()
      await expect(card.getByRole('form')).toHaveCount(0)
      await expect(card).toContainText('Five-a-side with the club')
      await card.getByRole('button', { name: L ? /^Edit/ : /^Modifier/ }).click()
      await card.getByLabel(L ? 'Title' : 'Titre').fill('')
      await card.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('article', { name: /Five-a-side/ })).toHaveCount(0)
      await expect(page.getByRole('article', { name: L ? /Football/ : /Football/ }).last()).toContainText('Friendly match')
    })

    test('completed sessions have no Edit button and the API refuses them', async ({ page }) => {
      await page.goto('/plan')
      await page.waitForLoadState('networkidle')
      const completed = page.getByRole('article', { name: L ? /Done/ : /Terminée|Faite/ })
      await expect(completed.first()).toBeVisible()
      await expect(completed.first().getByRole('button', { name: L ? /^Edit/ : /^Modifier/ })).toHaveCount(0)
      const res = await page.context().request.patch(`/api/plan/sessions/${COMPLETED}`, { data: { title: 'x' } })
      expect(res.status()).toBe(409)
      const bad = await page.context().request.patch(`/api/plan/sessions/${RACE}`, { data: { sportType: 'swim' } })
      expect(bad.status()).toBe(400)
      const unknown = await page.context().request.patch('/api/plan/sessions/00000000-0000-4000-8000-0000000003ff', { data: { title: 'x' } })
      expect(unknown.status()).toBe(404)
    })
  })
}
