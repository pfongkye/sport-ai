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

    test('distance and duration follow each other at the same pace, and the zone can change', async ({ page }, testInfo) => {
      const project = testInfo.project.name
      await page.goto('/plan')
      await page.waitForLoadState('networkidle')
      await goToLastWeek(page)
      const race = page.getByRole('article', { name: /race|compétition/i }).last()
      await race.scrollIntoViewIfNeeded()
      await race.getByRole('button', { name: L ? /^Edit/ : /^Modifier/ }).click()
      const form = race.getByRole('form')
      const distance = form.getByLabel('Distance (km)')
      const hours = form.getByLabel(L ? 'Hours' : 'Heures')
      const minutes = form.getByLabel('Minutes')
      const seconds = form.getByLabel(L ? 'Seconds' : 'Secondes')
      const pace = form.getByText(L ? /^Pace:/ : /^Allure :/)
      const keep = form.getByRole('checkbox')

      // The form starts with the session's targets (10 km in 40:00 = 4:00 /km).
      await expect(distance).toHaveValue('10')
      await expect(hours).toHaveValue('')
      await expect(minutes).toHaveValue('40')
      await expect(seconds).toHaveValue('0')
      await expect(pace).toContainText('4:00 /km')
      await expect(keep).toBeChecked()
      await expectNoHorizontalOverflow(page)
      await form.getByRole('group', { name: L ? 'Duration' : 'Durée' }).scrollIntoViewIfNeeded()
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-5-targets.png`, style })

      // Distance changes the duration at the same pace (decimal comma accepted).
      await distance.fill(L ? '12.5' : '12,5')
      await expect(minutes).toHaveValue('50')
      await expect(seconds).toHaveValue('0')
      await expect(pace).toContainText('4:00 /km')
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-6-distance-changed.png`, style })

      // Duration changes the distance, up to 3 digits of metres rounded to 10 m.
      await minutes.fill('30')
      await expect(distance).toHaveValue('7.5')

      // Without "keep the same pace" the fields are independent and the pace follows them.
      await keep.uncheck()
      await distance.fill('8')
      await expect(minutes).toHaveValue('30')
      await expect(pace).toContainText('3:45 /km')
      await form.getByLabel(L ? 'Heart rate zone' : 'Zone de fréquence cardiaque').selectOption('3')
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-7-independent.png`, style })

      const request = page.waitForRequest((r) => r.url().includes(`/api/plan/sessions/${RACE}`) && r.method() === 'PATCH')
      await form.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      // Only what changed is sent: no title, description or sport.
      expect((await request).postDataJSON()).toEqual({ targetDistanceM: 8000, targetDurationS: 1800, targetHrZone: 3 })
      await expect(race).toContainText(L ? '8.00 km · 30:00 · Zone 3' : '8,00 km · 30:00 · Zone 3')
      await expect(race).toContainText('Race day: 10 km')
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-8-targets-saved.png`, style })
    })

    test('invalid targets are refused before any request, and a target can be removed', async ({ page }) => {
      const requests: string[] = []
      page.on('request', (r) => {
        if (r.method() === 'PATCH' && r.url().includes('/api/plan/sessions/')) requests.push(r.url())
      })
      await page.goto('/plan')
      await page.waitForLoadState('networkidle')
      await goToLastWeek(page)
      const race = page.getByRole('article', { name: /race|compétition/i }).last()
      await race.getByRole('button', { name: L ? /^Edit/ : /^Modifier/ }).click()
      const form = race.getByRole('form')

      await form.getByLabel('Distance (km)').fill('abc')
      await form.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(form.getByRole('alert')).toContainText(L ? 'Enter a distance' : 'Saisissez une distance')
      await form.getByLabel('Distance (km)').fill('300')
      await form.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(form.getByRole('alert')).toContainText(L ? 'Enter a distance' : 'Saisissez une distance')
      await form.getByLabel('Distance (km)').fill('10')
      await form.getByLabel('Minutes').fill('75')
      await form.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      await expect(form.getByRole('alert')).toContainText(L ? 'Enter a distance' : 'Saisissez une distance')
      expect(requests).toEqual([])

      // Clearing the distance and the duration removes both targets (the zone is kept).
      await form.getByLabel('Distance (km)').fill('')
      await form.getByLabel('Minutes').fill('')
      await form.getByLabel(L ? 'Seconds' : 'Secondes').fill('')
      const request = page.waitForRequest((r) => r.url().includes(`/api/plan/sessions/${RACE}`) && r.method() === 'PATCH')
      await form.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      expect((await request).postDataJSON()).toEqual({ targetDistanceM: null, targetDurationS: null })
      await expect(race).not.toContainText(L ? '10.00 km' : '10,00 km')
      await expect(race).not.toContainText('40:00 ·')
    })

    test('a session without a duration: the pace appears once both fields are filled, then they follow each other', async ({ page }) => {
      await page.goto('/plan')
      await page.waitForLoadState('networkidle')
      await goToLastWeek(page)
      const race = page.getByRole('article', { name: /race|compétition/i }).last()
      const edit = race.getByRole('button', { name: L ? /^Edit/ : /^Modifier/ })

      // Remove only the duration and save: the session keeps a distance and has no pace.
      await edit.click()
      await race.getByLabel('Minutes').fill('')
      await race.getByLabel(L ? 'Seconds' : 'Secondes').fill('')
      const saved = page.waitForRequest((r) => r.url().includes(`/api/plan/sessions/${RACE}`) && r.method() === 'PATCH')
      await race.getByRole('button', { name: L ? 'Save' : 'Enregistrer' }).click()
      expect((await saved).postDataJSON()).toEqual({ targetDurationS: null })
      await expect(race.getByRole('form')).toHaveCount(0)
      // Wait for the refreshed card (distance only) before reopening the form.
      await expect(race.getByText(L ? /^10\.00 km$/ : /^10,00 km$/)).toBeVisible()

      // Reopen: no pace and no "keep the same pace" yet. Filling the duration gives both.
      await edit.click()
      const form = race.getByRole('form')
      await expect(form.getByText(L ? /Enter a distance and a duration/ : /Saisissez une distance et une durée/)).toBeVisible()
      await expect(form.getByRole('checkbox')).toHaveCount(0)
      await form.getByLabel('Minutes').fill('50')
      await expect(form.getByText(L ? /^Pace:/ : /^Allure :/)).toContainText('5:00 /km')
      await expect(form.getByRole('checkbox')).toBeChecked()

      // From now on the 5:00 /km pace is kept: 20 km takes 1 h 40.
      await form.getByLabel('Distance (km)').fill('20')
      await expect(form.getByLabel(L ? 'Hours' : 'Heures')).toHaveValue('1')
      await expect(form.getByLabel('Minutes')).toHaveValue('40')
      await expect(form.getByLabel(L ? 'Seconds' : 'Secondes')).toHaveValue('0')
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
