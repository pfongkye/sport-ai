import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/ai-model-per-role'
const NONE = { coach: null, analyst: null, nutrition: null, meal: null, habits: null }

type Put = { status: number; json?: unknown }

async function open(page: Page, baseURL: string, lang: 'en' | 'fr', put: Put = { status: 200 }) {
  const context = page.context()
  await signIn(context, baseURL, `e2e-ai-roles-${lang}`)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  const bodies: Record<string, unknown>[] = []
  await page.route('**/api/settings/ai/models', async (r) => {
    const req = r.request()
    if (req.method() !== 'PUT') return r.fulfill({ json: { models: NONE } })
    bodies.push(req.postDataJSON())
    if (put.status !== 200) return r.fulfill({ status: put.status, json: put.json })
    const b = req.postDataJSON() as Record<string, string>
    const models = Object.fromEntries(Object.keys(NONE).map((k) => [k, b[k]?.trim() || null]))
    return r.fulfill({ json: { models } })
  })
  await page.goto('/settings')
  await page.addStyleTag({ content: style })
  return { bodies, form: page.getByTestId('ai-roles-form') }
}

async function shot(page: Page, project: string, lang: 'en' | 'fr', name: string) {
  if (project !== 'mobile-390x844') return
  await page.getByTestId('ai-roles-form').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${project}-${lang}-${name}.png` })
}

for (const lang of ['en', 'fr'] as const) {
  const en = lang === 'en'
  test.describe(`AI models by role (${lang})`, () => {
    test('default state, editing, save, then an empty override goes back to the default', async ({
      page,
      baseURL,
    }, info) => {
      const project = info.project.name
      const { bodies, form } = await open(page, baseURL!, lang)
      await expect(form).toBeVisible()
      await expectNoHorizontalOverflow(page)
      for (const role of ['coach', 'analyst', 'nutrition', 'meal', 'habits']) {
        await expect(page.locator(`#ai-role-${role}`)).toHaveValue('')
        await expect(page.locator(`#ai-role-${role}`)).toHaveAttribute(
          'placeholder',
          new RegExp(en ? 'Default: ' : 'Par défaut : ')
        )
      }
      // The meal slot warns that the model must support images.
      await expect(form).toContainText(en ? 'must support images' : 'doit accepter les images')
      await shot(page, project, lang, '1-default')

      await page.locator('#ai-role-coach').fill('openai/gpt-5-mini')
      await page.locator('#ai-role-meal').fill('google/gemini-3.5-flash-lite')
      await shot(page, project, lang, '2-editing')

      const save = form.getByRole('button', {
        name: en ? 'Save models' : 'Enregistrer les modèles',
      })
      await save.click()
      await expect(
        page.getByRole('status').filter({ hasText: en ? 'Models saved' : 'Modèles enregistrés' })
      ).toBeVisible()
      expect(bodies[0]).toMatchObject({
        coach: 'openai/gpt-5-mini',
        meal: 'google/gemini-3.5-flash-lite',
        analyst: null,
        nutrition: null,
        habits: null,
      })
      await expect(page.locator('#ai-role-coach')).toHaveValue('openai/gpt-5-mini')
      await expectNoHorizontalOverflow(page)

      // Emptying a field and saving sends an empty string, which the server stores as NULL (default model).
      await page.locator('#ai-role-coach').fill('')
      await save.click()
      await expect(page.locator('#ai-role-coach')).toHaveValue('')
      expect(bodies[1]).toMatchObject({ coach: '', meal: 'google/gemini-3.5-flash-lite' })
      await shot(page, project, lang, '3-empty-override')
    })

    test('shows the server message when a model name is refused', async ({
      page,
      baseURL,
    }, info) => {
      const text = en
        ? 'Invalid model name for one of the roles.'
        : "Nom de modèle invalide pour l'un des rôles."
      const { form } = await open(page, baseURL!, lang, {
        status: 400,
        json: { error: text, code: 'invalid_model', role: 'meal' },
      })
      await page.locator('#ai-role-meal').fill('bad model name')
      await form
        .getByRole('button', { name: en ? 'Save models' : 'Enregistrer les modèles' })
        .click()
      await expect(page.getByRole('alert').filter({ hasText: text })).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await shot(page, info.project.name, lang, '4-error')
    })

    test('falls back to the generic message for a non-JSON error', async ({ page, baseURL }) => {
      const { form } = await open(page, baseURL!, lang, { status: 502 })
      await form
        .getByRole('button', { name: en ? 'Save models' : 'Enregistrer les modèles' })
        .click()
      await expect(
        page.getByRole('alert').filter({
          hasText: en ? 'Could not save your models' : "Impossible d'enregistrer vos modèles",
        })
      ).toBeVisible()
    })
  })
}
