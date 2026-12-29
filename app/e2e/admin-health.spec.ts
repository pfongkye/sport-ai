import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/** Read-only health section of the admin portal. The stub serves fixed runs and webhook events (see HEALTH_RUNS). */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/admin-portal-v2'

async function open(page: Page, baseURL: string, lang: 'en' | 'fr' = 'en') {
  await signIn(page.context(), baseURL, 'e2e-admin-health')
  await page.context().addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/admin')
  await page.addStyleTag({ content: style })
}

test('shows run counts, failed runs and webhook errors', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!)
  const box = page.getByTestId('admin-health')
  await expect(box.getByTestId('admin-health-run-succeeded')).toContainText('3')
  await expect(box.getByTestId('admin-health-run-failed')).toContainText('1')
  await expect(box.getByTestId('admin-health-run-gave_up')).toContainText('1')
  await expect(box.getByTestId('admin-health-run-pending')).toContainText('0')

  const problems = box.getByTestId('admin-health-problem')
  await expect(problems).toHaveCount(2)
  await expect(problems.first()).toContainText('OpenAI request failed: 429 rate limit reached')
  await expect(problems.first()).toContainText('athlete-mobile-360x800@example.com')
  await expect(problems.nth(1)).toContainText('Gave up')

  await expect(box.getByTestId('admin-health-strava-total')).toContainText('7')
  await expect(box.getByTestId('admin-health-strava-processed')).toContainText('5')
  await expect(box.getByTestId('admin-health-strava-pending')).toContainText('2')
  await expect(box.getByTestId('admin-health-strava-errors')).toContainText('1')
  await expect(box.getByText('Oldest pending: 26 h')).toBeVisible()
  await expect(box.getByTestId('admin-health-event-error')).toContainText('Strava 401: token expired')

  await expectNoHorizontalOverflow(page)
  await box.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-health.png`, style })
})

test('a non-admin never gets the page', async ({ page, baseURL }) => {
  await signIn(page.context(), baseURL!, 'e2e-nofeat-health')
  await mockBrowserApis(page)
  expect((await page.goto('/admin'))?.status()).toBe(404)
})

test('French', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!, 'fr')
  await expect(page.getByRole('heading', { name: 'État du système' })).toBeVisible()
  await expect(page.getByTestId('admin-health').getByText('Plus ancien en attente : 26 h')).toBeVisible()
  await expectNoHorizontalOverflow(page)
  if (testInfo.project.name === 'mobile-390x844') {
    await page.getByTestId('admin-health').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-health-fr.png`, style })
  }
})
