import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './support/auth'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * "Delete account" section of /settings (task 6 of .kiro/specs/account-deletion; Req 2, 3.4, 3.5, 7).
 * The real DELETE /api/account and GET /api/account/export run against the stub Supabase. Each test has its
 * own `e2e-acct-<kind>-<project>-ui-<scenario>-<lang>-r<retry>` token (see the header of stub-supabase.mjs:
 * pages need the athlete's email in allowed_emails, seeded at start-up for these token names).
 */
const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/account-delete-settings'
const SHOT_PROJECTS = ['desktop-1280x800', 'mobile-360x800']
const STUB = `http://localhost:${process.env.STUB_SUPABASE_PORT || 54321}`

type Lang = 'en' | 'fr'
const TXT = {
  en: {
    locale: 'en-US',
    word: 'DELETE',
    otherWord: 'SUPPRIMER',
    heading: 'Delete account',
    label: 'Type DELETE to confirm',
    listItem: 'Your coach conversations',
    permanent: 'Deletion is permanent and cannot be undone.',
    comeBack: 'To use SportAI again you need a new invitation, and the new account starts empty.',
    ai: 'Requests already sent to your AI provider cannot be recalled by SportAI.',
    exportLink: 'Download my data',
    button: 'Delete my account',
    hintOff: /stays disabled until you type DELETE/,
    hintOn: /The word matches/,
    dialogTitle: 'Delete your account for good?',
    cancel: 'Cancel',
    confirm: 'Yes, delete everything',
    reauthTitle: 'Sign in again to continue',
    reauthButton: 'Sign in with Google again',
    adminTitle: 'This account cannot be deleted here',
    adminBody: 'An administrator account cannot be deleted here.',
    failedTitle: 'The deletion did not finish',
    failedStep: 'It stopped at: deleting your sign-in account.',
    retry: 'Try again',
    deletedHeading: 'Your account has been deleted',
  },
  fr: {
    locale: 'fr-FR',
    word: 'SUPPRIMER',
    otherWord: 'DELETE',
    heading: 'Supprimer le compte',
    label: 'Saisissez SUPPRIMER pour confirmer',
    listItem: 'Vos conversations avec le coach',
    permanent: 'La suppression est définitive et ne peut pas être annulée.',
    comeBack: 'Pour utiliser de nouveau SportAI, vous avez besoin d’une nouvelle invitation',
    ai: 'SportAI ne peut pas rappeler les requêtes déjà envoyées à votre fournisseur d’IA.',
    exportLink: 'Télécharger mes données',
    button: 'Supprimer mon compte',
    hintOff: /reste désactivé tant que vous n’avez pas saisi SUPPRIMER/,
    hintOn: /Le mot correspond/,
    dialogTitle: 'Supprimer définitivement votre compte ?',
    cancel: 'Annuler',
    confirm: 'Oui, tout supprimer',
    reauthTitle: 'Reconnectez-vous pour continuer',
    reauthButton: 'Se reconnecter avec Google',
    adminTitle: 'Ce compte ne peut pas être supprimé ici',
    adminBody: 'Un compte administrateur ne peut pas être supprimé ici.',
    failedTitle: 'La suppression n’est pas terminée',
    failedStep: 'Elle s’est arrêtée à l’étape : suppression de votre compte de connexion.',
    retry: 'Réessayer',
    deletedHeading: 'Votre compte a été supprimé',
  },
} as const

async function open(
  page: Page,
  info: TestInfo,
  kind: 'fresh' | 'stale' | 'flaky' | 'admin',
  scenario: string,
  lang: Lang
) {
  const baseURL = info.project.use.baseURL!
  const token = `e2e-acct-${kind}-${info.project.name}-ui-${scenario}-${lang}-r${info.retry}`
  await fetch(`${STUB}/__e2e/acct-reset`, { method: 'POST', body: JSON.stringify({ token }) })
  const context = page.context()
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await signIn(context, baseURL, token)
  await page.goto('/settings')
  const section = page.getByTestId('delete-account')
  await expect(section).toBeVisible()
  return { section, token }
}

async function shot(page: Page, info: TestInfo, lang: Lang, name: string, target: Locator | null) {
  if (!SHOT_PROJECTS.includes(info.project.name)) return
  const path = `${SHOT_DIR}/${info.project.name}-${lang}-${name}.png`
  // The sticky mobile header would be painted in the middle of a tall element screenshot.
  if (target)
    await target.screenshot({ path, style: `${style} header { visibility: hidden !important }` })
  else await page.screenshot({ path, style })
}

const deleteRequests = (page: Page) => {
  const seen: string[] = []
  page.on('request', (r) => {
    if (r.method() === 'DELETE' && new URL(r.url()).pathname === '/api/account') seen.push(r.url())
  })
  return seen
}

for (const lang of ['en', 'fr'] as const) {
  const L = TXT[lang]

  test.describe(`Delete account section (${lang})`, () => {
    test('shows what is deleted and keeps the button disabled with a reason', async ({
      page,
    }, info) => {
      const { section } = await open(page, info, 'fresh', 'default', lang)
      await expect(section.getByRole('heading', { level: 2, name: L.heading })).toBeVisible()
      await expect(section.getByRole('heading', { level: 3 }).first()).toBeVisible()
      await expect(section.getByRole('listitem').filter({ hasText: L.listItem })).toBeVisible()
      expect(await section.getByRole('listitem').count()).toBe(8)
      await expect(section.getByText(L.permanent)).toBeVisible()
      await expect(section.getByText(L.comeBack)).toBeVisible()
      await expect(section.getByText(L.ai)).toBeVisible()

      const button = section.getByRole('button', { name: L.button })
      await expect(button).toBeDisabled()
      await expect(button).toHaveAccessibleDescription(L.hintOff)
      await expect(section.getByLabel(L.label)).toHaveValue('')
      await expect(section.getByTestId('delete-account-export')).toHaveAttribute(
        'href',
        '/api/account/export'
      )

      // The section is the last block of the page.
      expect(await section.evaluate((el) => el.nextElementSibling === null)).toBe(true)

      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '1-default', section)
    })

    test('enables the button only when the word matches, in any case', async ({ page }, info) => {
      const { section } = await open(page, info, 'fresh', 'word', lang)
      const input = section.getByLabel(L.label)
      const button = section.getByRole('button', { name: L.button })

      await input.fill(L.word.slice(0, -1))
      await expect(button).toBeDisabled()
      await input.fill('yes please')
      await expect(button).toBeDisabled()
      await input.fill(L.otherWord) // the other language's word does not enable the button in this language
      await expect(button).toBeDisabled()

      await input.fill(` ${L.word.toLowerCase()} `)
      await expect(button).toBeEnabled()
      await expect(button).toHaveAccessibleDescription(L.hintOn)
      await input.fill(L.word)
      await expect(button).toBeEnabled()
      await input.fill(`${L.word}x`)
      await expect(button).toBeDisabled()
      await expect(button).toHaveAccessibleDescription(L.hintOff)

      await input.fill(L.word)
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '2-word-typed', section)
    })

    test('the final dialog cancels without sending anything', async ({ page }, info) => {
      const { section } = await open(page, info, 'fresh', 'dialog', lang)
      const requests = deleteRequests(page)
      await section.getByLabel(L.label).fill(L.word)
      const button = section.getByRole('button', { name: L.button })
      await button.click()

      const dialog = page.getByRole('alertdialog', { name: L.dialogTitle })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: L.cancel })).toBeFocused()
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '3-final-dialog', null)

      await dialog.getByRole('button', { name: L.cancel }).click()
      await expect(dialog).toBeHidden()
      await expect(button).toBeFocused()
      // Escape closes it too.
      await button.click()
      await expect(dialog).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()

      expect(requests).toEqual([])
      await expect(page).toHaveURL(/\/settings/)
    })

    test('deletes the account and goes to /account-deleted', async ({ page }, info) => {
      const { section, token } = await open(page, info, 'fresh', 'success', lang)
      const me = await (
        await fetch(`${STUB}/auth/v1/user`, { headers: { authorization: `Bearer ${token}` } })
      ).json()
      await fetch(`${STUB}/__e2e/storage`, {
        method: 'POST',
        body: JSON.stringify({ bucket: 'activities', paths: [`${me.id}/activities/run.fit`] }),
      })
      await section.getByLabel(L.label).fill(L.word.toLowerCase())
      await section.getByRole('button', { name: L.button }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: L.confirm }).click()

      await expect(page).toHaveURL(/\/account-deleted$/)
      await expect(page.getByRole('heading', { level: 1, name: L.deletedHeading })).toBeVisible()
      const left = await (await fetch(`${STUB}/__e2e/storage?bucket=activities`)).json()
      expect(left).not.toContain(`${me.id}/activities/run.fit`)
      const cookies = (await page.context().cookies()).filter(
        (c) => c.name.startsWith('sb-sportai-auth') && c.value !== ''
      )
      expect(cookies).toEqual([])
    })

    test('asks for a new Google sign-in when the last sign-in is too old, and returns to the section', async ({
      page,
    }, info) => {
      const { section } = await open(page, info, 'stale', 'stale', lang)
      const authorize: string[] = []
      await page.route('**/auth/v1/authorize**', (route) => {
        authorize.push(route.request().url())
        return route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Google</h1>' })
      })

      await section.getByLabel(L.label).fill(L.word)
      await section.getByRole('button', { name: L.button }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: L.confirm }).click()

      const reauth = section.getByTestId('delete-account-reauth')
      await expect(reauth).toBeVisible()
      await expect(reauth.getByText(L.reauthTitle)).toBeVisible()
      await expect(section.getByRole('button', { name: L.button })).toHaveCount(0)
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '4-sign-in-again', section)

      await reauth.getByRole('button', { name: L.reauthButton }).click()
      await expect.poll(() => authorize.length).toBe(1)
      const url = new URL(authorize[0])
      expect(url.searchParams.get('provider')).toBe('google')
      const redirect = new URL(url.searchParams.get('redirect_to')!)
      expect(redirect.pathname).toBe('/api/auth/callback')
      expect(redirect.origin).toBe(new URL(info.project.use.baseURL!).origin)
      expect(redirect.searchParams.get('next')).toBe('/settings#delete-account')
    })

    test('an administrator sees why the account cannot be deleted, and no delete button', async ({
      page,
    }, info) => {
      const { section } = await open(page, info, 'admin', 'admin', lang)
      const blocked = section.getByTestId('delete-account-admin')
      await expect(blocked).toBeVisible()
      await expect(blocked.getByText(L.adminTitle)).toBeVisible()
      await expect(blocked.getByText(L.adminBody)).toBeVisible()
      await expect(section.getByRole('button', { name: L.button })).toHaveCount(0)
      await expect(section.getByRole('textbox')).toHaveCount(0)
      await expect(section.getByTestId('delete-account-export')).toBeVisible() // the export stays available
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '5-admin-blocked', section)
    })

    test('a 409 answer replaces the form with the administrator message', async ({
      page,
    }, info) => {
      const { section } = await open(page, info, 'fresh', 'conflict', lang)
      await page.route('**/api/account', (route) =>
        route.request().method() === 'DELETE'
          ? route.fulfill({
              status: 409,
              contentType: 'application/json',
              body: JSON.stringify({ error: 'x' }),
            })
          : route.continue()
      )
      await section.getByLabel(L.label).fill(L.word)
      await section.getByRole('button', { name: L.button }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: L.confirm }).click()
      await expect(section.getByTestId('delete-account-admin').getByText(L.adminBody)).toBeVisible()
      await expect(section.getByRole('button', { name: L.button })).toHaveCount(0)
    })

    test('shows the failed step, then Try again finishes the deletion without leaving the page', async ({
      page,
    }, info) => {
      const { section } = await open(page, info, 'flaky', 'flaky', lang)
      const requests = deleteRequests(page)
      // Document loads: the retry must be a fetch from this page, so the only one after it is /account-deleted.
      const documents: string[] = []
      page.on('request', (r) => {
        if (r.resourceType() === 'document') documents.push(new URL(r.url()).pathname)
      })
      await section.getByLabel(L.label).fill(L.word)
      await section.getByRole('button', { name: L.button }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: L.confirm }).click()

      const failed = section.getByTestId('delete-account-failed')
      await expect(failed).toBeVisible()
      await expect(failed.getByText(L.failedTitle)).toBeVisible()
      await expect(failed.getByText(L.failedStep)).toBeVisible()
      await expect(page).toHaveURL(/\/settings/)
      await expectNoHorizontalOverflow(page)
      await shot(page, info, lang, '6-error-retry', section)

      const before = documents.length
      await failed.getByRole('button', { name: L.retry }).click()
      await expect(page).toHaveURL(/\/account-deleted$/)
      expect(requests).toHaveLength(2) // the same request, sent again from the loaded page
      expect(documents.slice(before)).toEqual(['/account-deleted']) // no page load before the retry's answer
    })

    test('the export link downloads the full export', async ({ page }, info) => {
      const { section } = await open(page, info, 'fresh', 'export', lang)
      // First call compiles the route under `next dev`; do it outside the download wait.
      const warm = await page.context().request.get('/api/account/export', { timeout: 50_000 })
      expect(warm.status()).toBe(200)
      expect(warm.headers()['cache-control']).toBe('no-store')
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        section.getByRole('link', { name: L.exportLink }).click(),
      ])
      expect(download.suggestedFilename()).toMatch(/^sport-ai-account-\d{4}-\d{2}-\d{2}\.json$/)
      await expect(page).toHaveURL(/\/settings/)
    })
  })
}
