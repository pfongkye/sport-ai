import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Account actions in the admin portal: disable / enable, reset AI settings. The stub keeps the bans and the
 * own-key flags in memory for every token, so each project works on its own athlete (`athlete-<project>` for
 * disable, `keyed-<project>` for the reset).
 */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/admin-portal-v2'

async function open(page: Page, baseURL: string, lang: 'en' | 'fr' = 'en') {
  await signIn(page.context(), baseURL, 'e2e-admin-actions')
  await page.context().addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/admin')
  await page.addStyleTag({ content: style })
}
const row = (page: Page, email: string) => page.locator(`[data-testid="admin-athlete"][data-email="${email}"]`)

test('disable asks for a confirmation, shows the badge, and enable undoes it', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!)
  const email = `athlete-${testInfo.project.name}@example.com`
  await expect(row(page, email).getByTestId('admin-disabled-badge')).toHaveCount(0)

  await row(page, email).getByRole('button', { name: 'Disable account' }).click()
  const dialog = row(page, email).getByRole('alertdialog')
  await expect(dialog).toContainText(`This signs ${email} out and blocks sign-in.`)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(row(page, email).getByRole('alertdialog')).toHaveCount(0)
  await expect(row(page, email).getByTestId('admin-disabled-badge')).toHaveCount(0)

  await row(page, email).getByRole('button', { name: 'Disable account' }).click()
  await page.getByLabel('Search by email').fill(email)
  await expectNoHorizontalOverflow(page)
  await row(page, email).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-disable-confirm.png`, style })
  await row(page, email).getByRole('button', { name: 'Confirm' }).click()
  await expect(row(page, email).getByTestId('admin-disabled-badge')).toHaveText('Disabled')
  await expect(row(page, email).getByRole('button', { name: 'Enable account' })).toBeVisible()
  await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-disabled.png`, style })

  await page.reload()
  await expect(row(page, email).getByTestId('admin-disabled-badge')).toHaveText('Disabled')

  await row(page, email).getByRole('button', { name: 'Enable account' }).click()
  await row(page, email).getByRole('button', { name: 'Confirm' }).click()
  await expect(row(page, email).getByTestId('admin-disabled-badge')).toHaveCount(0)
  await page.reload()
  await expect(row(page, email).getByTestId('admin-disabled-badge')).toHaveCount(0)
})

test('an admin account has no disable button', async ({ page, baseURL }) => {
  await open(page, baseURL!)
  await expect(row(page, 'e2e@example.com').getByRole('button', { name: 'Reset AI settings' })).toBeVisible()
  await expect(row(page, 'e2e@example.com').getByRole('button', { name: 'Disable account' })).toHaveCount(0)
})

test('API refuses to disable an admin', async ({ page, baseURL }) => {
  await signIn(page.context(), baseURL!, 'e2e-admin-actions-api')
  const res = await page.context().request.post('/api/admin/athletes', {
    data: { userId: '00000000-0000-4000-8000-000000000001', action: 'disable' },
  })
  expect(res.status()).toBe(409)
  await signIn(page.context(), baseURL!, 'e2e-nofeat-actions')
  const denied = await page.context().request.post('/api/admin/athletes', {
    data: { userId: '00000000-0000-4000-8000-000000000011', action: 'disable' },
  })
  expect(denied.status()).toBe(404)
})

test('reset AI settings removes the own key note after a confirmation', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!)
  const email = `keyed-${testInfo.project.name}@example.com`
  await expect(row(page, email).getByText('Own key, not limited')).toBeVisible()
  await row(page, email).getByRole('button', { name: 'Reset AI settings' }).click()
  await expect(row(page, email).getByRole('alertdialog')).toContainText("deletes " + email + "'s own API key")
  await row(page, email).getByRole('button', { name: 'Confirm' }).click()
  await expect(row(page, email).getByText('Own key, not limited')).toHaveCount(0)
  await expect(row(page, email).getByLabel('Daily limit for this athlete')).toBeVisible()
  await page.reload()
  await expect(row(page, email).getByText('Own key, not limited')).toHaveCount(0)
})

test('French', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!, 'fr')
  // keyed-<project>: nobody disables it, unlike athlete-<project> which the first test toggles in parallel.
  const email = `keyed-${testInfo.project.name}@example.com`
  await row(page, email).getByRole('button', { name: 'Désactiver le compte' }).click()
  await expect(row(page, email).getByRole('alertdialog')).toContainText('Cela déconnecte')
  await expectNoHorizontalOverflow(page)
  if (testInfo.project.name === 'mobile-390x844') {
    await row(page, email).scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-disable-confirm-fr.png`, style })
  }
})
