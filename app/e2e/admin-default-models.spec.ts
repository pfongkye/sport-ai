import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Default models per provider in the admin portal. app_settings is one shared row in the stub, so only the
 * desktop project writes. The phone projects only check the layout.
 */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/admin-portal-v2'

async function open(page: Page, baseURL: string, lang: 'en' | 'fr' = 'en') {
  await signIn(page.context(), baseURL, 'e2e-admin-models')
  await page.context().addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/admin')
  await page.addStyleTag({ content: style })
}

test('layout on a phone', async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name === 'desktop-1280x800', 'covered by the desktop test')
  await open(page, baseURL!)
  const box = page.getByTestId('admin-default-models')
  await expect(box.getByLabel('Default model')).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await box.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-default-models.png`, style })
})

test('saves defaults for a provider, keeps them per provider, and clears them', async ({ page, baseURL }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1280x800', 'one shared settings row: desktop only')
  await open(page, baseURL!)
  const box = page.getByTestId('admin-default-models')

  await box.getByLabel('Provider').selectOption('anthropic')
  await box.getByLabel('Default model', { exact: true }).fill('claude-test-1')
  await box.getByLabel('Coach', { exact: true }).fill('claude-coach-1')
  await box.getByRole('button', { name: 'Save defaults' }).click()
  await expect(box.getByRole('status')).toHaveText('Defaults saved.')
  await box.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-default-models.png`, style })

  await box.getByLabel('Provider').selectOption('openai')
  await expect(box.getByLabel('Default model', { exact: true })).toHaveValue('')
  await box.getByLabel('Provider').selectOption('anthropic')
  await expect(box.getByLabel('Default model', { exact: true })).toHaveValue('claude-test-1')

  await page.reload()
  const again = page.getByTestId('admin-default-models')
  await again.getByLabel('Provider').selectOption('anthropic')
  await expect(again.getByLabel('Coach', { exact: true })).toHaveValue('claude-coach-1')

  await again.getByLabel('Coach', { exact: true }).fill('bad id')
  await again.getByRole('button', { name: 'Save defaults' }).click()
  await expect(again.getByRole('alert')).toHaveText('Invalid model id for this provider')

  await again.getByLabel('Default model', { exact: true }).fill('')
  await again.getByLabel('Coach', { exact: true }).fill('')
  await again.getByRole('button', { name: 'Save defaults' }).click()
  await expect(again.getByRole('status')).toHaveText('Defaults saved.')
  await page.reload()
  await page.getByTestId('admin-default-models').getByLabel('Provider').selectOption('anthropic')
  await expect(page.getByTestId('admin-default-models').getByLabel('Default model', { exact: true })).toHaveValue('')
})

test('API: non-admin gets 404', async ({ page, baseURL }) => {
  await signIn(page.context(), baseURL!, 'e2e-nofeat-models')
  const res = await page.context().request.put('/api/admin/models', { data: { provider: 'openai', models: { default: 'gpt-x' } } })
  expect(res.status()).toBe(404)
})

test('French', async ({ page, baseURL }, testInfo) => {
  await open(page, baseURL!, 'fr')
  await expect(page.getByRole('heading', { name: 'Modèles par défaut' })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  if (testInfo.project.name === 'mobile-390x844') {
    await page.getByTestId('admin-default-models').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-default-models-fr.png`, style })
  }
})
