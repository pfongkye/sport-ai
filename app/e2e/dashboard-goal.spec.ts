import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// The stub remembers profiles.primary_goal per access token, so each test gets its own token.
const tokenFor = (project: string, title: string) => `e2e-goal-${project}-${title.replace(/\W+/g, '-')}`
const style = 'nextjs-portal { display: none !important }'

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  await signIn(context, baseURL!, tokenFor(testInfo.project.name, testInfo.title))
  await mockBrowserApis(page)
})

async function openEditor(page: Page, name: string) {
  // Wait for hydration: a click before React attaches its handler does nothing.
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name }).click()
}

test('edit the goal inline, persisted across reloads', async ({ page }, testInfo) => {
  await page.goto('/dashboard')
  await expect(page.getByText('Goal: Run a sub-4h marathon')).toBeVisible()

  await openEditor(page, 'Edit goal')
  const input = page.getByLabel('Goal', { exact: true })
  await expect(input).toHaveValue('Run a sub-4h marathon')
  await expect(input).toHaveAttribute('maxlength', '300')
  await input.fill('  Run a   half marathon in 1h45 ')
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/dashboard-goal-edit.png`, style })
  await input.press('Enter')

  await expect(page.getByText('Goal: Run a half marathon in 1h45')).toBeVisible()
  await expect(input).toBeHidden()
  await page.reload()
  await expect(page.getByText('Goal: Run a half marathon in 1h45')).toBeVisible()
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/dashboard-goal-saved.png`, style })
})

test('Escape and Cancel discard the edit', async ({ page }) => {
  await page.goto('/dashboard')
  await openEditor(page, 'Edit goal')
  const input = page.getByLabel('Goal', { exact: true })
  await input.fill('Something else')
  await input.press('Escape')
  await expect(page.getByText('Goal: Run a sub-4h marathon')).toBeVisible()

  await page.getByRole('button', { name: 'Edit goal' }).click()
  await page.getByLabel('Goal', { exact: true }).fill('Another')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('Goal: Run a sub-4h marathon')).toBeVisible()
})

test('a server error keeps the editor open and shows a message', async ({ page }) => {
  await page.route('**/api/profile/goal', (route) =>
    route.fulfill({ status: 500, json: { error: 'boom: raw server text' } })
  )
  await page.goto('/dashboard')
  await openEditor(page, 'Edit goal')
  await page.getByLabel('Goal', { exact: true }).fill('New goal')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Something went wrong on our side', { exact: false })).toBeVisible()
  await expect(page.getByText('boom: raw server text')).toHaveCount(0)
  await expect(page.getByLabel('Goal', { exact: true })).toBeVisible()
})

test('clearing the goal shows the empty state, then a goal can be set again', async ({ page }, testInfo) => {
  await page.goto('/dashboard')
  await openEditor(page, 'Edit goal')
  await page.getByLabel('Goal', { exact: true }).fill('   ')
  await page.getByRole('button', { name: 'Save' }).click()

  await expect(page.getByText('No goal set')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Set a goal' })).toBeVisible()
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/dashboard-goal-empty.png`, style })

  await page.getByRole('button', { name: 'Set a goal' }).click()
  await page.getByLabel('Goal', { exact: true }).fill('Stay healthy')
  await page.getByLabel('Goal', { exact: true }).press('Enter')
  await expect(page.getByText('Goal: Stay healthy')).toBeVisible()
})

test('French labels', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
  await page.goto('/dashboard')
  await expect(page.getByText('Objectif : Run a sub-4h marathon')).toBeVisible()
  await openEditor(page, "Modifier l'objectif")
  const input = page.getByLabel('Objectif', { exact: true })
  await input.fill('')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect(page.getByText('Aucun objectif défini')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Définir un objectif' })).toBeVisible()
})
