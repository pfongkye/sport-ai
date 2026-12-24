import { test, expect } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

const style = 'nextjs-portal { display: none !important }'

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  await signIn(context, baseURL!, `e2e-theme-${testInfo.project.name}`)
  await mockBrowserApis(page)
})

const isDark = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.classList.contains('dark'))

test('system preference: OS dark gives dark, OS light gives light', async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/dashboard')
  expect(await isDark(page)).toBe(true)
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/theme-dashboard-dark.png`, style })

  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/dashboard')
  expect(await isDark(page)).toBe(false)
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/theme-dashboard-light.png`, style })
})

test('settings switch overrides the OS, persists across reloads, System clears it', async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/settings')
  await page.waitForLoadState('networkidle')
  const group = page.getByRole('group', { name: 'Theme' }).last()

  await group.getByRole('button', { name: 'Light' }).click()
  expect(await isDark(page)).toBe(false)
  await expect(group.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  expect(await isDark(page)).toBe(false)
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/theme-settings-light.png`, style })

  await group.getByRole('button', { name: 'Dark' }).click()
  expect(await isDark(page)).toBe(true)
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/theme-settings-dark.png`, style })

  await group.getByRole('button', { name: 'System' }).click()
  expect(await page.evaluate(() => localStorage.getItem('sportai-theme'))).toBeNull()
  expect(await isDark(page)).toBe(true) // OS is dark
})

test('French labels', async ({ page, context, baseURL }, testInfo) => {
  await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
  await page.goto('/settings')
  await page.waitForLoadState('networkidle')
  const group = page.getByRole('group', { name: 'Thème' }).last()
  await expect(group.getByRole('button', { name: 'Sombre' })).toBeVisible()
  await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/theme-settings-fr.png`, style })
})

for (const scheme of ['light', 'dark'] as const) {
  test(`login shows the logo (${scheme})`, async ({ page, context }, testInfo) => {
    await context.clearCookies()
    await page.emulateMedia({ colorScheme: scheme })
    await page.goto('/login')
    await page.waitForLoadState('networkidle')
    const logo = page.locator('main img[src*="logo.png"], main img[src*="logo"]').first()
    await expect(logo).toBeVisible()
    expect(await logo.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(100)
    await expectNoHorizontalOverflow(page)
    await page.screenshot({ path: `e2e-screenshots/${testInfo.project.name}/theme-login-${scheme}.png`, style })
  })
}

test('sidebar and header show the badge, not a letter tile', async ({ page }, testInfo) => {
  await page.goto('/dashboard')
  await page.waitForLoadState('networkidle')
  const mark = page.locator('a[href="/dashboard"] img').filter({ visible: true }).first()
  await expect(mark).toBeVisible()
  expect(await mark.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
  expect(testInfo.project.name).toBeTruthy()
})

test('favicon.ico is served as an icon (Next must be able to decode it)', async ({ request }) => {
  const res = await request.get('/favicon.ico')
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toMatch(/image\/(x-icon|vnd\.microsoft\.icon)/)
  expect((await res.body()).length).toBeGreaterThan(100)
})

test('page head links the SVG icon and it is served', async ({ page, request }) => {
  await page.goto('/dashboard')
  const href = await page.locator('link[rel="icon"][type="image/svg+xml"]').first().getAttribute('href')
  expect(href).toBeTruthy()
  const res = await request.get(href!)
  expect(res.status()).toBe(200)
  expect(res.headers()['content-type']).toContain('image/svg+xml')
})
