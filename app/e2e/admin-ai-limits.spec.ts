import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * AI usage limits in the admin portal. The stub keeps app_settings and ai_user_limits in memory for every
 * token, so the global limit (one value for all projects) is only edited by the desktop project, and each
 * project edits its own athlete.
 */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/admin-portal-v2'

async function open(page: Page, baseURL: string, lang: 'en' | 'fr' = 'en') {
  await signIn(page.context(), baseURL, 'e2e-admin-limits')
  await page.context().addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/admin')
  await page.addStyleTag({ content: style })
}

test('global limit: saves, validates and clears', async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1280x800', 'one shared global value: desktop only')
  await open(page, baseURL!)
  const box = page.getByTestId('admin-ai-limits')
  await expect(box.getByText("only the AI provider's own quota and credit apply", { exact: false }).first()).toBeVisible()
  await expect(box.getByTestId('admin-limits-status')).toHaveText('Limit check is working.')
  await box.getByLabel('Daily limit for every athlete').fill('forty')
  await box.getByRole('button', { name: 'Save limit' }).click()
  await expect(box.getByRole('alert')).toHaveText('Enter a whole number from 0 to 100000, or leave empty.')

  await box.getByLabel('Daily limit for every athlete').fill('40')
  await box.getByRole('button', { name: 'Save limit' }).click()
  await expect(box.getByRole('status')).toHaveText('Limit saved.')
  await box.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-ai-limits.png`, style })

  await page.reload()
  await expect(page.getByTestId('admin-ai-limits').getByLabel('Daily limit for every athlete')).toHaveValue('40')

  await page.getByTestId('admin-ai-limits').getByLabel('Daily limit for every athlete').fill('')
  await page.getByTestId('admin-ai-limits').getByRole('button', { name: 'Save limit' }).click()
  await expect(page.getByTestId('admin-ai-limits').getByRole('status')).toHaveText('Limit saved.')
  await page.reload()
  await expect(page.getByTestId('admin-ai-limits').getByLabel('Daily limit for every athlete')).toHaveValue('')
})

test('athlete limit: set, kept after reload, cleared', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!)
  const email = `athlete-${testInfo.project.name}@example.com`
  const row = () => page.locator(`[data-testid="admin-athlete"][data-email="${email}"]`)
  await row().getByLabel('Daily limit for this athlete').fill('7')
  await row().getByRole('button', { name: 'Save limit' }).click()
  await expect(row().getByLabel('Daily limit for this athlete')).toHaveValue('7')
  await page.getByLabel('Search by email').fill(email)
  await expectNoHorizontalOverflow(page)
  await page.getByTestId('admin-access').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-athlete-limit.png`, style })

  await page.reload()
  await expect(row().getByLabel('Daily limit for this athlete')).toHaveValue('7')
  await expect(row().getByText('0 requests today')).toBeVisible()

  await row().getByLabel('Daily limit for this athlete').fill('')
  await row().getByRole('button', { name: 'Save limit' }).click()
  await page.reload()
  await expect(row().getByLabel('Daily limit for this athlete')).toHaveValue('')
})

test('API: a non-admin cannot set a limit, an invalid cap is refused', async ({ page, baseURL }) => {
  await signIn(page.context(), baseURL!, 'e2e-nofeat-limits')
  const api = page.context().request
  expect((await api.put('/api/admin/limits', { data: { scope: 'global', cap: 1 } })).status()).toBe(404)
  await signIn(page.context(), baseURL!, 'e2e-admin-limits-api')
  expect((await api.put('/api/admin/limits', { data: { scope: 'global', cap: -1 } })).status()).toBe(400)
})

test('French', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!, 'fr')
  await expect(page.getByRole('heading', { name: "Limites d'usage de l'IA" })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  if (testInfo.project.name === 'mobile-390x844') {
    await page.getByTestId('admin-ai-limits').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-ai-limits-fr.png`, style })
  }
})
