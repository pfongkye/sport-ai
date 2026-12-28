import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Admin portal (/admin). The Playwright web server sets ADMIN_EMAILS=e2e@example.com, so the default
 * fixture user is the only admin. `e2e-nofeat-` tokens are nofeat@example.com (signed in, not an admin).
 * The stub keeps feature_access and global_ai_keys in memory for every token, so each project works on
 * its own athlete email and its own provider and puts everything back at the end.
 */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/admin-portal'

const PROVIDER_BY_PROJECT: Record<string, { id: string; label: string }> = {
  'mobile-360x800': { id: 'anthropic', label: 'Anthropic' },
  'mobile-390x844': { id: 'google', label: 'Google' },
  'desktop-1280x800': { id: 'mistral', label: 'Mistral' },
}

async function openAdmin(page: Page, baseURL: string, lang: 'en' | 'fr' = 'en') {
  await signIn(page.context(), baseURL, 'e2e-admin')
  await page.context().addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/admin')
  await page.addStyleTag({ content: style })
}

test.describe('who can reach the portal', () => {
  test('a signed-in athlete who is not an admin gets 404 on the page and the API', async ({ page, baseURL }) => {
    await signIn(page.context(), baseURL!, 'e2e-nofeat-admin')
    await mockBrowserApis(page)
    expect((await page.goto('/admin'))?.status()).toBe(404)
    const api = page.context().request
    expect((await api.get('/api/admin/keys')).status()).toBe(404)
    expect((await api.put('/api/admin/keys', { data: { provider: 'openai', apiKey: 'sk-12345678' } })).status()).toBe(404)
    expect((await api.put('/api/admin/features', { data: { email: 'a@example.com', feature: 'routes', enabled: true } })).status()).toBe(404)
  })

  test('a visitor with no session never reaches the portal API', async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL })
    const res = await ctx.request.get('/api/admin/keys', { maxRedirects: 0 })
    expect([307, 401]).toContain(res.status())
    await ctx.close()
  })

  test('the link is shown to admins only', async ({ page, baseURL }, testInfo) => {
    await signIn(page.context(), baseURL!, 'e2e-nofeat-adminlink')
    await mockBrowserApis(page)
    await page.goto('/settings')
    await expect(page.getByRole('link', { name: /admin portal/i })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)

    await signIn(page.context(), baseURL!, 'e2e-admin-link')
    await page.goto('/settings')
    await page.addStyleTag({ content: style })
    await expect(page.getByRole('link', { name: 'Open the admin portal' })).toBeVisible()
    if (testInfo.project.name === 'desktop-1280x800') {
      await expect(page.getByRole('link', { name: 'Admin', exact: true })).toBeVisible()
    }
    await page.getByRole('link', { name: 'Open the admin portal' }).click()
    await expect(page.getByRole('heading', { name: 'Admin portal' })).toBeVisible()
  })
})

test.describe('global AI keys', () => {
  test('saves a key, shows only its last 4 characters, then removes it', async ({ page, baseURL }, testInfo) => {
    const { id, label } = PROVIDER_BY_PROJECT[testInfo.project.name]
    await openAdmin(page, baseURL!)
    await expect(page.getByRole('heading', { name: 'Admin portal' })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-default.png`, style })

    const form = page.getByTestId(`admin-key-${id}`)
    await expect(form.getByTestId(`admin-key-status-${id}`)).toHaveText('No key')
    await expect(form.getByRole('button', { name: 'Save key' })).toBeDisabled()

    const secret = `sk-test-${id}-secret-9f3a`
    await form.getByLabel(label).fill(secret)
    await form.getByRole('button', { name: 'Save key' }).click()
    await expect(form.getByRole('status')).toHaveText('Key saved.')
    await expect(form.getByTestId(`admin-key-status-${id}`)).toHaveText('Portal key (ends in 9f3a)')
    await expect(form.getByLabel(label)).toHaveValue('')
    expect(await page.content()).not.toContain(secret)
    await form.scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-key-saved.png`, style })

    await page.reload()
    await expect(page.getByTestId(`admin-key-status-${id}`)).toHaveText('Portal key (ends in 9f3a)')
    expect(await page.content()).not.toContain(secret)

    await page.getByTestId(`admin-key-${id}`).getByRole('button', { name: 'Remove' }).click()
    await expect(page.getByTestId(`admin-key-${id}`).getByRole('status')).toHaveText('Key removed.')
    await expect(page.getByTestId(`admin-key-status-${id}`)).toHaveText('No key')
  })

  test('the API refuses a key that is too short', async ({ page, baseURL }) => {
    await signIn(page.context(), baseURL!, 'e2e-admin-short')
    const res = await page.context().request.put('/api/admin/keys', { data: { provider: 'openai', apiKey: 'short' } })
    expect(res.status()).toBe(400)
  })
})

test.describe('module access', () => {
  test('lists athletes, shows env-locked modules, grants and revokes a module', async ({ page, baseURL }, testInfo) => {
    await openAdmin(page, baseURL!)
    const email = `athlete-${testInfo.project.name}@example.com`
    const row = page.locator(`[data-testid="admin-athlete"][data-email="${email}"]`)

    // routesonly@ is on FEATURE_ROUTES_EMAILS: shown on, locked, with the variable name.
    const envRow = page.locator('[data-testid="admin-athlete"][data-email="routesonly@example.com"]')
    await expect(envRow.getByLabel('Routes')).toBeChecked()
    await expect(envRow.getByLabel('Routes')).toBeDisabled()
    await expect(envRow.getByText('FEATURE_ROUTES_EMAILS', { exact: false })).toBeVisible()
    await expect(envRow.getByLabel('Nutrition')).not.toBeChecked()

    await expect(row.getByLabel('Nutrition')).not.toBeChecked()
    await expect(row.getByText('Has not signed in yet')).toBeVisible()
    await row.getByLabel('Nutrition').click()
    await expect(row.getByLabel('Nutrition')).toBeChecked()
    await expect(row.getByLabel('Routes')).not.toBeChecked()

    await page.getByLabel('Search by email').fill(email)
    await expect(page.getByTestId('admin-athlete')).toHaveCount(1)
    await expectNoHorizontalOverflow(page)
    await page.getByTestId('admin-access').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-access-granted.png`, style })

    await page.reload()
    await page.getByLabel('Search by email').fill(email)
    await expect(page.locator(`[data-email="${email}"]`).getByLabel('Nutrition')).toBeChecked()

    await page.locator(`[data-email="${email}"]`).getByLabel('Nutrition').click()
    await expect(page.locator(`[data-email="${email}"]`).getByLabel('Nutrition')).not.toBeChecked()
    await page.reload()
    await page.getByLabel('Search by email').fill(email)
    await expect(page.locator(`[data-email="${email}"]`).getByLabel('Nutrition')).not.toBeChecked()
  })

  test('adds an email that has not signed in and rejects an invalid one', async ({ page, baseURL }, testInfo) => {
    await openAdmin(page, baseURL!)
    const email = `invited-${testInfo.project.name}@example.com`
    await page.getByLabel('Add an email').fill('not-an-email')
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(page.getByTestId('admin-access').getByRole('alert')).toHaveText('Enter a valid email address.')
    await page.getByTestId('admin-access').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-add-email-error.png`, style })

    await page.getByLabel('Add an email').fill(email.toUpperCase())
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    const row = page.locator(`[data-email="${email}"]`)
    await expect(row).toBeVisible()
    await row.getByLabel('Routes').click()
    await expect(row.getByLabel('Routes')).toBeChecked()
    await row.getByLabel('Routes').click()
    await expect(row.getByLabel('Routes')).not.toBeChecked()
  })

  test('a granted athlete gets the module and a revoked one loses it', async ({ page, baseURL }, testInfo) => {
    // The fixture admin is also an athlete: their own Nutrition comes from the env list, so use the API only
    // to prove the grant is written with the lowercase email the guards read.
    await signIn(page.context(), baseURL!, 'e2e-admin-grant')
    const email = `invited-${testInfo.project.name}-api@example.com`
    const api = page.context().request
    const on = await api.put('/api/admin/features', { data: { email: email.toUpperCase(), feature: 'nutrition', enabled: true } })
    expect(await on.json()).toEqual({ email, feature: 'nutrition', granted: true, viaEnv: false })
    const off = await api.put('/api/admin/features', { data: { email, feature: 'nutrition', enabled: false } })
    expect(await off.json()).toMatchObject({ granted: false })
  })
})

test('French', async ({ page, baseURL }, testInfo) => {
  await openAdmin(page, baseURL!, 'fr')
  await expect(page.getByRole('heading', { name: "Portail d'administration" })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Clés IA globales' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Accès aux modules' })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  if (testInfo.project.name === 'mobile-390x844') {
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-fr.png`, style })
  }
})
