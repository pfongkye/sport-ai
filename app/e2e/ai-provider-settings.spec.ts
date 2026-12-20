import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

const SECRET = 'sk-or-v1-e2e-secret-value-9f3a'
const style = 'nextjs-portal { display: none !important }'
// Committed PNGs: one phone and the desktop in English, the phone in French.
const SHOT_DIR = '../docs/pr-screenshots/openrouter-api-key'

async function open(page: Page, baseURL: string, lang: 'en' | 'fr', putStatus = 200) {
  const context = page.context()
  await signIn(context, baseURL, `e2e-ai-settings-${lang}`)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  const bodies: string[] = []
  await page.route('**/api/settings/ai', async (r) => {
    const req = r.request()
    if (req.method() === 'PUT') {
      bodies.push(req.postData() ?? '')
      if (putStatus !== 200) return r.fulfill({ status: putStatus, json: { error: 'nope' } })
      const b = req.postDataJSON()
      return r.fulfill({
        json: { provider: b.provider, model: b.model, hasKey: !!b.apiKey, keyHint: b.apiKey ? b.apiKey.slice(-4) : null },
      })
    }
    if (req.method() === 'DELETE') {
      return r.fulfill({ json: { provider: 'openai', model: 'gpt-4o', hasKey: false, keyHint: null } })
    }
    return r.fulfill({ json: { provider: 'openai', model: 'gpt-4o', hasKey: false, keyHint: null } })
  })
  await page.goto('/settings')
  await page.addStyleTag({ content: style })
  return { bodies, form: page.getByTestId('ai-provider-form') }
}

async function shot(page: Page, project: string, lang: 'en' | 'fr', name: string) {
  const keep = project === 'mobile-390x844' || (project === 'desktop-1280x800' && lang === 'en')
  if (!keep) return
  const form = page.getByTestId('ai-provider-form')
  await form.scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${project}-${lang}-${name}.png` })
}

for (const lang of ['en', 'fr'] as const) {
  test.describe(`AI provider settings (${lang})`, () => {
    test('default state, then OpenRouter key save and remove', async ({ page, baseURL }, info) => {
      const project = info.project.name
      const { bodies, form } = await open(page, baseURL!, lang)
      await expect(form).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await expect(page.getByLabel('Provider').or(page.getByLabel('Fournisseur'))).toHaveValue('openai')
      await expect(page.getByTestId('ai-key-status')).toContainText(lang === 'en' ? 'No key saved' : 'Aucune clé')
      await shot(page, project, lang, '1-default')

      await page.locator('#ai-provider').selectOption('openrouter')
      await expect(page.locator('#ai-model')).toHaveValue('openai/gpt-4o-mini')
      await expect(page.getByRole('link', { name: /openrouter\.ai\/keys/ })).toBeVisible()
      await page.locator('#ai-model').fill('anthropic/claude-3.5-sonnet')
      await page.locator('#ai-api-key').fill(SECRET)
      await expect(page.locator('#ai-api-key')).toHaveAttribute('type', 'password')
      await shot(page, project, lang, '2-editing')

      await form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('status').filter({ hasText: lang === 'en' ? 'saved' : 'enregistrés' })).toBeVisible()
      expect(JSON.parse(bodies[0])).toMatchObject({ provider: 'openrouter', model: 'anthropic/claude-3.5-sonnet', apiKey: SECRET })
      // After saving, the key is cleared from the field and only the last 4 characters show.
      await expect(page.locator('#ai-api-key')).toHaveValue('')
      await expect(page.locator('#ai-api-key')).toHaveAttribute('placeholder', '••••9f3a')
      await expect(page.getByTestId('ai-key-status')).toContainText('9f3a')
      expect(await page.content()).not.toContain(SECRET)
      await expectNoHorizontalOverflow(page)
      await shot(page, project, lang, '3-saved')

      await form.getByRole('button', { name: lang === 'en' ? 'Remove key' : 'Supprimer la clé' }).click()
      await expect(page.getByTestId('ai-key-status')).toContainText(lang === 'en' ? 'No key saved' : 'Aucune clé')
      await expect(page.locator('#ai-provider')).toHaveValue('openai')
      await shot(page, project, lang, '4-removed')
    })

    test('shows an error when saving fails', async ({ page, baseURL }, info) => {
      const { form } = await open(page, baseURL!, lang, 500)
      await page.locator('#ai-provider').selectOption('openrouter')
      await page.locator('#ai-api-key').fill(SECRET)
      await form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('alert').filter({ hasText: lang === 'en' ? 'Could not save' : "Impossible d'enregistrer" })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await shot(page, info.project.name, lang, '5-error')
    })
  })
}
