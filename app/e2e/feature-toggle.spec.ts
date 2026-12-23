import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Feature toggle by email (lib/features). The Playwright web server sets
 * FEATURE_ROUTES_EMAILS=e2e@, routesonly@ and FEATURE_NUTRITION_EMAILS=e2e@; the stub Supabase maps the
 * token prefix to the email: `e2e-nofeat-` -> nofeat@ (no module), `e2e-routesonly-` -> routesonly@,
 * anything else -> e2e@ (both modules).
 */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/feature-toggle'

type Who = 'nofeat' | 'routesonly' | 'both'
async function openAs(page: Page, baseURL: string, who: Who, path: string) {
  const token = who === 'both' ? 'e2e-feature-both' : `e2e-${who}-feature`
  await signIn(page.context(), baseURL, token)
  await mockBrowserApis(page)
  await page.goto(path)
  await page.addStyleTag({ content: style })
}

const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true })

for (const [who, routes, nutrition] of [
  ['nofeat', false, false],
  ['routesonly', true, false],
  ['both', true, true],
] as const) {
  test.describe(`navigation and settings for ${who}`, () => {
    test('nav links follow the lists', async ({ page, baseURL }, testInfo) => {
      await openAs(page, baseURL!, who, '/dashboard')
      await expect(link(page, 'Activities')).toBeVisible()
      await expect(link(page, 'Routes')).toHaveCount(routes ? 1 : 0)
      await expect(link(page, 'Nutrition')).toHaveCount(nutrition ? 1 : 0)
      await expectNoHorizontalOverflow(page)
      if (testInfo.project.name === 'mobile-390x844') {
        await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-nav-${who}.png`, style })
      }
    })

    test('settings show only the available sections and model roles', async ({ page, baseURL }, testInfo) => {
      await openAs(page, baseURL!, who, '/settings')
      const form = page.getByTestId('ai-roles-form')
      await expect(form).toBeVisible()
      for (const always of ['Coach', 'Analyst', 'Habits and replan']) {
        await expect(form.getByText(always, { exact: true })).toBeVisible()
      }
      await expect(form.getByText('Nutritionist', { exact: true })).toHaveCount(nutrition ? 1 : 0)
      await expect(form.getByText('Meal photo analysis', { exact: true })).toHaveCount(nutrition ? 1 : 0)
      await expect(page.getByRole('heading', { name: 'Dietary preferences' })).toHaveCount(nutrition ? 1 : 0)
      // The meal-photo hint on model suggestions only exists with the nutrition feature.
      await expect(page.getByText(/meal analysis/i)).toHaveCount(nutrition ? 1 : 0)
      await expectNoHorizontalOverflow(page)
      if (testInfo.project.name === 'mobile-390x844') {
        await form.scrollIntoViewIfNeeded()
        await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-settings-roles-${who}.png`, style })
      }
    })
  })
}

test.describe('pages and API for an athlete on no list', () => {
  test('/routes and /nutrition are 404', async ({ page, baseURL }, testInfo) => {
    await signIn(page.context(), baseURL!, 'e2e-nofeat-pages')
    await mockBrowserApis(page)
    for (const path of ['/routes', '/nutrition']) {
      const res = await page.goto(path)
      expect(res?.status()).toBe(404)
    }
    if (testInfo.project.name === 'mobile-390x844') {
      await page.addStyleTag({ content: style })
      await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-nutrition-404.png`, style })
    }
  })

  test('/api/nutrition and /api/routes answer 404, and model roles are limited', async ({ page, baseURL }) => {
    await signIn(page.context(), baseURL!, 'e2e-nofeat-api')
    const api = page.context().request
    for (const path of ['/api/nutrition/today', '/api/nutrition/preferences', '/api/routes']) {
      const res = await api.get(`${baseURL}${path}`)
      expect(res.status(), path).toBe(404)
      expect(await res.json()).toEqual({ error: 'This feature is not available for your account.' })
    }
    const suggest = await api.post(`${baseURL}/api/routes/suggest`, { data: { distanceKm: 8 } })
    expect(suggest.status()).toBe(404)
    const models = await api.get(`${baseURL}/api/settings/ai/models`)
    expect(Object.keys((await models.json()).models).sort()).toEqual(['analyst', 'coach', 'habits'])
  })

  test('routesonly: /routes opens, /nutrition is 404', async ({ page, baseURL }) => {
    await signIn(page.context(), baseURL!, 'e2e-routesonly-pages')
    await mockBrowserApis(page)
    expect((await page.goto('/routes'))?.status()).toBe(200)
    expect((await page.goto('/nutrition'))?.status()).toBe(404)
  })
})
