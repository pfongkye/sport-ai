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
