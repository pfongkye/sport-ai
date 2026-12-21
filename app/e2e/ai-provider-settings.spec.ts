import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

const SECRET = 'sk-or-v1-e2e-secret-value-9f3a'
const SERVER_409 = 'Server says: key required for the new provider.'
const style = 'nextjs-portal { display: none !important }'
// Committed PNGs: one phone and the desktop in English, the phone in French.
const SHOT_DIR = '../docs/pr-screenshots/openrouter-api-key'

type PutMock = number | { status: number; json?: unknown; body?: string; verified?: boolean }

async function open(page: Page, baseURL: string, lang: 'en' | 'fr', putMock: PutMock = 200) {
  const mock = typeof putMock === 'number' ? { status: putMock } : putMock
  const putStatus = mock.status
  const context = page.context()
  await signIn(context, baseURL, `e2e-ai-settings-${lang}`)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  const bodies: string[] = []
  await page.route('**/api/settings/ai', async (r) => {
    const req = r.request()
    if (req.method() === 'PUT') {
      bodies.push(req.postData() ?? '')
      if (putStatus === 409) return r.fulfill({ status: 409, json: { error: SERVER_409 } })
      if (mock.body !== undefined) return r.fulfill({ status: putStatus, contentType: 'text/html', body: mock.body })
      if (putStatus !== 200) return r.fulfill({ status: putStatus, json: mock.json ?? { error: 'nope' } })
      const b = req.postDataJSON()
      return r.fulfill({
        json: {
          provider: b.provider,
          model: b.model,
          hasKey: !!b.apiKey,
          keyHint: b.apiKey ? b.apiKey.slice(-4) : null,
          ...(mock.verified === undefined ? {} : { verified: mock.verified }),
        },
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
      await expect(page.locator('#ai-model')).toHaveValue('mistralai/mistral-small-2603')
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

    test('shows the server message for a failed save, not the generic one', async ({ page, baseURL }, info) => {
      const msg = lang === 'en' ? 'database update missing' : 'mise à jour de la base manquante'
      const { form } = await open(page, baseURL!, lang, {
        status: 500,
        json: {
          error:
            lang === 'en'
              ? 'The server is not ready for this provider yet (database update missing). This is not caused by your key.'
              : "Le serveur n'est pas encore prêt pour ce fournisseur (mise à jour de la base manquante). Votre clé n'est pas en cause.",
          code: 'db_migration_missing',
        },
      })
      await page.locator('#ai-provider').selectOption('openrouter')
      await page.locator('#ai-api-key').fill(SECRET)
      await form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('alert').filter({ hasText: msg })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await shot(page, info.project.name, lang, '8-server-error')
    })

    test('shows the key rejected message', async ({ page, baseURL }, info) => {
      const text = lang === 'en' ? 'OpenRouter rejected this API key.' : "OpenRouter a refusé cette clé API."
      const { form } = await open(page, baseURL!, lang, { status: 400, json: { error: text, code: 'key_rejected' } })
      await page.locator('#ai-provider').selectOption('openrouter')
      await page.locator('#ai-api-key').fill(SECRET)
      await form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible()
      await expect(page.getByTestId('ai-key-status')).toContainText(lang === 'en' ? 'No key saved' : 'Aucune clé')
      await shot(page, info.project.name, lang, '7-key-rejected')
    })

    test('falls back to the generic message for a non-JSON error, without blaming the key', async ({ page, baseURL }, info) => {
      const { form } = await open(page, baseURL!, lang, { status: 502, body: '<html>Bad Gateway</html>' })
      await page.locator('#ai-provider').selectOption('openrouter')
      await page.locator('#ai-api-key').fill(SECRET)
      await form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' }).click()
      const alert = page.getByRole('alert').filter({ hasText: lang === 'en' ? 'Could not save' : "Impossible d'enregistrer" })
      await expect(alert).toBeVisible()
      await expect(alert).not.toContainText(lang === 'en' ? 'Check the key' : 'Vérifiez la clé')
      await shot(page, info.project.name, lang, '5-error')
    })

    test('shows a note when the key could not be verified', async ({ page, baseURL }, info) => {
      const { form } = await open(page, baseURL!, lang, { status: 200, verified: false })
      await page.locator('#ai-provider').selectOption('openrouter')
      await page.locator('#ai-api-key').fill(SECRET)
      await form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' }).click()
      await expect(
        page.getByRole('status').filter({ hasText: lang === 'en' ? 'could not be reached to check the key' : "n'a pas pu être joint" })
      ).toBeVisible()
      await shot(page, info.project.name, lang, '9-saved-unverified')
    })

    test('shows a network message when the request fails', async ({ page, baseURL }) => {
      const { form } = await open(page, baseURL!, lang)
      await page.route('**/api/settings/ai', (r) => (r.request().method() === 'PUT' ? r.abort() : r.fallback()))
      await page.locator('#ai-provider').selectOption('openrouter')
      await page.locator('#ai-api-key').fill(SECRET)
      await form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('alert').filter({ hasText: lang === 'en' ? 'Could not reach the server' : 'Impossible de joindre' })).toBeVisible()
    })

    test('blocks a provider switch without a new key and keeps the saved key', async ({ page, baseURL }, info) => {
      const { bodies, form } = await open(page, baseURL!, lang)
      const save = form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' })
      await page.locator('#ai-provider').selectOption('openrouter')
      await page.locator('#ai-api-key').fill(SECRET)
      await save.click()
      await expect(page.getByTestId('ai-key-status')).toContainText('9f3a')
      expect(bodies).toHaveLength(1)

      await page.locator('#ai-provider').selectOption('anthropic')
      const warning = page.getByTestId('ai-switch-warning')
      await expect(warning).toBeVisible()
      await expect(warning).toContainText(lang === 'en' ? 'current key is kept' : 'clé actuelle est conservée')
      await expect(save).toBeDisabled()
      // The saved key and its hint are untouched and nothing was sent.
      await expect(page.getByTestId('ai-key-status')).toContainText('9f3a')
      await expect(page.locator('#ai-api-key')).toHaveAttribute('placeholder', '••••9f3a')
      expect(bodies).toHaveLength(1)
      await expectNoHorizontalOverflow(page)
      await shot(page, info.project.name, lang, '6-switch-blocked')

      // Entering a key for the new provider unblocks Save.
      await page.locator('#ai-api-key').fill('sk-ant-e2e-new-key-1111')
      await expect(save).toBeEnabled()
      await expect(warning).toBeHidden()
    })

    test('shows the server message when the switch is refused with 409', async ({ page, baseURL }) => {
      const { form } = await open(page, baseURL!, lang, 409)
      await page.locator('#ai-provider').selectOption('openrouter')
      await page.locator('#ai-api-key').fill(SECRET)
      await form.getByRole('button', { name: lang === 'en' ? 'Save' : 'Enregistrer' }).click()
      await expect(page.getByRole('alert').filter({ hasText: SERVER_409 })).toBeVisible()
    })
  })
}
