import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Login allow-list in the admin portal. The stub seeds allowed_emails with the three fixture emails, so
 * the list is always on and an email added here never signs anyone out in parallel tests. Each project adds
 * and removes its own email.
 */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/admin-portal-v2'

async function open(page: Page, baseURL: string, lang: 'en' | 'fr' = 'en') {
  await signIn(page.context(), baseURL, 'e2e-admin-allow')
  await page.context().addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/admin')
  await page.addStyleTag({ content: style })
}

test('adds and removes an allowed email, the seeded ones are listed', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!)
  const email = `allowed-${testInfo.project.name}@example.com`
  const box = page.getByTestId('admin-allow-list')

  await expect(box.locator('[data-testid="admin-allowed"][data-email="nofeat@example.com"]')).toBeVisible()
  await expect(box.getByText('ALLOWED_EMAILS', { exact: false })).toHaveCount(0)

  await box.getByLabel('Allow an email').fill('nope')
  await box.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(box.getByRole('alert')).toHaveText('Enter a valid email address.')

  await box.getByLabel('Allow an email').fill(email.toUpperCase())
  await box.getByRole('button', { name: 'Add', exact: true }).click()
  const row = box.locator(`[data-testid="admin-allowed"][data-email="${email}"]`)
  await expect(row).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await box.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-allow-list.png`, style })

  await page.reload()
  await expect(page.locator(`[data-testid="admin-allowed"][data-email="${email}"]`)).toBeVisible()

  await page.locator(`[data-testid="admin-allowed"][data-email="${email}"]`).getByRole('button', { name: 'Remove' }).click()
  await expect(page.locator(`[data-email="${email}"][data-testid="admin-allowed"]`)).toHaveCount(0)
})

test('a non-admin cannot change the allow-list', async ({ page, baseURL }) => {
  await signIn(page.context(), baseURL!, 'e2e-nofeat-allow')
  const res = await page.context().request.put('/api/admin/allowed-emails', { data: { email: 'a@example.com', allowed: true } })
  expect(res.status()).toBe(404)
})

test('French', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!, 'fr')
  await expect(page.getByRole('heading', { name: "Liste d'accès à la connexion" })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  if (testInfo.project.name === 'mobile-390x844') {
    await page.getByTestId('admin-allow-list').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-allow-list-fr.png`, style })
  }
})
