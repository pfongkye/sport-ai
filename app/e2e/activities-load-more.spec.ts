import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// Activities feed: cursor pagination with a "Load more" button. The `e2e-many-` token makes the stub
// serve 45 activities (27 runs, 18 cycles; pairs share started_at) and apply eq/or/order/limit like PostgREST.
// Set PR_SHOTS_DIR to write the screenshots somewhere else (used for the PR images).
const tokenFor = (info: TestInfo) => `e2e-many-${info.project.name}-${info.title.replace(/\W+/g, '-')}`
const style = 'nextjs-portal { display: none !important }'
const rows = (page: Page) => page.locator('a[data-activity-id]')
// `bottom`: scroll the page to its end first, so end-of-list UI (button, message, error) is in the viewport.
const shot = async (page: Page, info: TestInfo, name: string, bottom = false) => {
  if (bottom) await page.evaluate(() => document.querySelector('main')?.scrollTo(0, 1e6) ?? window.scrollTo(0, 1e6))
  if (bottom) await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.screenshot({
    path: process.env.PR_SHOTS_DIR
      ? `${process.env.PR_SHOTS_DIR}/${info.project.name}-${name}.png`
      : `e2e-screenshots/${info.project.name}/activities-${name}.png`,
    style,
  })
}

test.beforeEach(async ({ context, page, baseURL }, info) => {
  await signIn(context, baseURL!, tokenFor(info))
  await mockBrowserApis(page)
})

async function open(page: Page, lang: 'en' | 'fr' = 'en') {
  await page.goto('/activities')
  await page.waitForLoadState('networkidle')
  if (lang === 'fr') {
    await page.goto('/settings')
    await page.waitForLoadState('networkidle')
    await page.getByLabel('Language', { exact: true }).selectOption('fr')
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
    await page.goto('/activities')
    await page.waitForLoadState('networkidle')
  }
}

test('Load more appends pages without duplicates until the end', async ({ page }, info) => {
  await open(page)
  await expect(rows(page)).toHaveCount(20)
  const more = page.getByRole('button', { name: 'Load more' })
  await expect(more).toBeEnabled()
  await expect(page.getByText('No more activities')).toHaveCount(0)
  await expectNoHorizontalOverflow(page)
  await shot(page, info, 'first-page')

  // Hold the response to capture the loading state.
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  await page.route('**/api/activities?*', async (route) => {
    await gate
    await route.continue()
  })
  await more.click()
  const busy = page.getByRole('button', { name: 'Loading…' })
  await expect(busy).toBeDisabled()
  await expect(busy).toHaveAttribute('aria-busy', 'true')
  await shot(page, info, 'loading')
  release()
  await page.unroute('**/api/activities?*')

  await expect(rows(page)).toHaveCount(40)
  await expect(page.getByRole('status').filter({ hasText: '20 more activities loaded' })).toHaveCount(1)
  // Focus moves to the first new row (index 20), the list keeps its order.
  await expect(rows(page).nth(20)).toBeFocused()
  await shot(page, info, 'after-load-more')

  await page.getByRole('button', { name: 'Load more' }).click()
  await expect(rows(page)).toHaveCount(45)
  await expect(page.getByText('No more activities', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '5 more activities loaded. No more activities' })).toHaveCount(1)
  const ids = await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-activity-id')))
  expect(new Set(ids).size).toBe(45)
  // Newest first, ties broken by id desc: the stub ids grow with n while started_at shrinks every two rows.
  expect(ids.slice(0, 2).map((i) => i!.slice(-4))).toEqual(['0502', '0501'])
  expect(ids[44]).toMatch(/0545$/)
  await page.getByText('No more activities', { exact: true }).scrollIntoViewIfNeeded()
  await shot(page, info, 'end', true)
})

test('a failed load shows a friendly message and can be retried', async ({ page }, info) => {
  await open(page)
  await page.route('**/api/activities?*', (route) =>
    route.fulfill({ status: 500, json: { error: 'boom: raw server text' } })
  )
  await page.getByRole('button', { name: 'Load more' }).click()
  const alert = page.getByRole('alert').filter({ hasText: /\w/ })
  await expect(alert).toContainText('Something went wrong on our side')
  await expect(page.getByText('boom: raw server text')).toHaveCount(0)
  await expect(rows(page)).toHaveCount(20)
  await expectNoHorizontalOverflow(page)
  await alert.scrollIntoViewIfNeeded()
  await shot(page, info, 'error', true)

  await page.unroute('**/api/activities?*')
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(rows(page)).toHaveCount(40)
  await expect(alert).toHaveCount(0)
})

test('the sport filter is applied by the server and paginates', async ({ page }, info) => {
  await open(page)
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/api/activities?')) requests.push(new URL(r.url()).search)
  })

  await page.getByRole('button', { name: /Run/ }).click()
  await expect(page.getByRole('button', { name: /Run/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveCount(20)
  expect(requests[0]).toContain('sport=run')
  expect(requests[0]).not.toContain('cursor=')
  await expect(page.locator('a[data-activity-id]', { hasText: 'Cycle' })).toHaveCount(0)
  await shot(page, info, 'filtered')

  await page.getByRole('button', { name: 'Load more' }).click()
  await expect(rows(page)).toHaveCount(27)
  expect(requests[1]).toContain('sport=run')
  expect(requests[1]).toContain('cursor=')
  await expect(page.getByText('No more activities', { exact: true })).toBeVisible()

  // Switching filters resets the list and the end message; "All" restores the server-rendered page.
  await page.getByRole('button', { name: /Cycl/ }).click()
  await expect(rows(page)).toHaveCount(18)
  await expect(page.getByText('No more activities')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(rows(page)).toHaveCount(20)
  await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible()
})

test('a slow response for a previous filter does not overwrite the current list', async ({ page }) => {
  await open(page)
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  await page.route('**/api/activities?*sport=run*', async (route) => {
    await gate
    await route.continue()
  })
  await page.getByRole('button', { name: /Run/ }).click()
  await page.getByRole('button', { name: /Cycl/ }).click()
  await expect(rows(page)).toHaveCount(18)
  release()
  await page.waitForTimeout(300)
  await expect(rows(page)).toHaveCount(18)
})

test('French: labels, announcements and errors', async ({ page }, info) => {
  await open(page, 'fr')
  await expect(page.getByRole('button', { name: 'Charger plus' })).toBeVisible()
  await shot(page, info, 'french')
  await page.getByRole('button', { name: 'Charger plus' }).click()
  await expect(rows(page)).toHaveCount(40)
  await expect(page.getByRole('status').filter({ hasText: '20 activités de plus chargées' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Charger plus' }).click()
  await expect(page.getByText("Plus d'activités", { exact: true })).toBeVisible()

  await page.getByRole('button', { name: /Course/ }).click()
  await page.route('**/api/activities?*', (route) => route.fulfill({ status: 429, json: { error: 'Too many' } }))
  await page.getByRole('button', { name: 'Toutes' }).click()
  await page.getByRole('button', { name: /Vélo/ }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Trop de demandes' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Réessayer' })).toBeVisible()
})
