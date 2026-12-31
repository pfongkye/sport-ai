import { test, expect, type APIResponse, type BrowserContext } from '@playwright/test'
import { signIn } from './support/auth'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Account deletion, tasks 3 and 4 of .kiro/specs/account-deletion (no Settings section yet).
 *  - the public /account-deleted page, English and French, signed out;
 *  - DELETE /api/account against the stub: status codes, files removed, cookies cleared, retry.
 * Every API test has its own stub athlete (token `e2e-acct-<kind>-<project>-<title>`), so the three
 * viewport projects and the tests of one project never share state.
 */
const SHOT_DIR = '../docs/pr-screenshots/account-deletion'
const SHOT_PROJECTS = ['desktop-1280x800', 'mobile-360x800']
const style = 'nextjs-portal { display: none !important }'
const STUB = `http://localhost:${process.env.STUB_SUPABASE_PORT || 54321}`

const PAGE_TEXT = {
  en: {
    locale: 'en-US',
    title: 'Your account has been deleted',
    body: 'Your SportAI account and all the data stored with it have been deleted. This cannot be undone.',
    link: 'Go to the sign-in page',
  },
  fr: {
    locale: 'fr-FR',
    title: 'Votre compte a été supprimé',
    body: 'Votre compte SportAI et toutes les données associées ont été supprimés. Cette action est irréversible.',
    link: 'Aller à la page de connexion',
  },
} as const

for (const lang of ['en', 'fr'] as const) {
  test(`/account-deleted is public and readable in ${lang}`, async ({ browser, baseURL }, testInfo) => {
    const t = PAGE_TEXT[lang]
    const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, locale: t.locale })
    const page = await ctx.newPage()
    const res = await page.goto('/account-deleted')
    expect(res?.status()).toBe(200)
    await expect(page).toHaveURL(/\/account-deleted$/) // not redirected to /login
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible()
    await expect(page.getByText(t.body)).toBeVisible()
    const link = page.getByRole('link', { name: t.link })
    await expect(link).toHaveAttribute('href', '/login')
    await expectNoHorizontalOverflow(page)
    if (SHOT_PROJECTS.includes(testInfo.project.name)) {
      await page.screenshot({ path: `${SHOT_DIR}/${testInfo.project.name}-${lang}-account-deleted.png`, style })
    }
    await ctx.close()
  })
}

// ---- DELETE /api/account -------------------------------------------------------------------------

const tokenFor = (kind: string, project: string, title: string) =>
  `e2e-acct-${kind}-${project}-${title.replace(/\W+/g, '-')}`

async function identity(token: string): Promise<{ id: string; email: string }> {
  const res = await fetch(`${STUB}/auth/v1/user`, { headers: { authorization: `Bearer ${token}` } })
  return res.json()
}
const seedFiles = (bucket: string, paths: string[]) =>
  fetch(`${STUB}/__e2e/storage`, { method: 'POST', body: JSON.stringify({ bucket, paths }) })
const filesIn = async (bucket: string): Promise<string[]> =>
  (await fetch(`${STUB}/__e2e/storage?bucket=${bucket}`)).json()
const seedEmail = async (table: 'allowed_emails' | 'feature_access', email: string) => {
  await fetch(`${STUB}/rest/v1/${table}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(table === 'allowed_emails' ? { email } : { email, feature: 'routes' }),
  })
}
const emailRows = async (table: string, email: string): Promise<unknown[]> =>
  (await fetch(`${STUB}/rest/v1/${table}?email=eq.${encodeURIComponent(email)}`)).json()

async function authCookies(context: BrowserContext) {
  // A cookie expired by the server may stay in the jar with an empty value: only a value counts as signed in.
  return (await context.cookies()).filter((c) => c.name.startsWith('sb-sportai-auth') && c.value !== '')
}
const del = (context: BrowserContext, data: unknown) => context.request.delete('/api/account', { data })
const setCookieNames = (res: APIResponse) =>
  res
    .headersArray()
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    .map((h) => h.value.split('=')[0])

test.describe('DELETE /api/account', () => {
  test('answers 401 without a session', async ({ playwright, baseURL }) => {
    const anon = await playwright.request.newContext({ baseURL })
    const res = await anon.delete('/api/account', { data: { confirm: 'DELETE' } })
    expect(res.status()).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
    await anon.dispose()
  })

  test('answers 401 reauth when the last sign-in is older than 10 minutes, and deletes nothing', async ({
    context,
    baseURL,
  }, testInfo) => {
    const token = tokenFor('stale', testInfo.project.name, testInfo.title)
    await signIn(context, baseURL!, token)
    const me = await identity(token)
    await seedFiles('activities', [`${me.id}/keep.fit`])
    const res = await del(context, { confirm: 'DELETE' })
    expect(res.status()).toBe(401)
    const body = await res.json()
    expect(body.reason).toBe('reauth_required')
    expect(body.error).toContain('sign in with Google again')
    expect(await filesIn('activities')).toContain(`${me.id}/keep.fit`)
    expect((await authCookies(context)).length).toBeGreaterThan(0)
  })

  test('answers 400 for a wrong confirmation word and 409 for an administrator', async ({
    context,
    baseURL,
  }, testInfo) => {
    await signIn(context, baseURL!, tokenFor('fresh', testInfo.project.name, testInfo.title))
    for (const confirm of ['', 'delete my account', 'yes']) {
      const res = await del(context, { confirm })
      expect(res.status()).toBe(400)
      expect((await res.json()).error).toContain('confirmation word')
    }

    await signIn(context, baseURL!, tokenFor('admin', testInfo.project.name, testInfo.title))
    const admin = await del(context, { confirm: 'DELETE' })
    expect(admin.status()).toBe(409)
    expect((await admin.json()).error).toContain('administrator account cannot be deleted')
  })

  test('deletes files and access-list rows, clears the cookies, and is idempotent', async ({
    context,
    baseURL,
  }, testInfo) => {
    const token = tokenFor('fresh', testInfo.project.name, testInfo.title)
    await signIn(context, baseURL!, token)
    const me = await identity(token)
    const other = `00000000-0000-4000-8000-${'f'.repeat(12)}`
    await seedFiles('activities', [
      ...Array.from({ length: 130 }, (_, i) => `${me.id}/activities/${String(i).padStart(3, '0')}.fit`),
      `${me.id}/top.gpx`,
      `${other}/activities/keep.fit`,
    ])
    await seedFiles('nutrition', [`${me.id}/meal.jpg`])
    await seedFiles('audio', [`${me.id}/voice/note.webm`, `${other}/keep.webm`])
    await seedEmail('allowed_emails', me.email)
    await seedEmail('feature_access', me.email)

    // SUPPRIMER, any case: the French confirmation word works too.
    const res = await del(context, { confirm: 'supprimer' })
    expect(res.status()).toBe(200)
    const body = await res.json()
    expect(body.deleted).toBe(true)
    expect(body.steps.map((s: { name: string }) => s.name)).toEqual([
      'strava',
      'webhook_events',
      'storage',
      'access_lists',
      'auth_user',
      'check',
    ])
    expect(body.steps[2].counts).toMatchObject({ activities: 131, nutrition: 1, audio: 1 })
    expect(body.steps.at(-1)).toMatchObject({ status: 'ok', count: 0 })

    const left = async (bucket: string) =>
      (await filesIn(bucket)).filter((p) => p.startsWith(`${me.id}/`) || p.startsWith(`${other}/`))
    expect(await left('activities')).toEqual([`${other}/activities/keep.fit`])
    expect(await left('nutrition')).toEqual([])
    expect(await left('audio')).toEqual([`${other}/keep.webm`])
    expect(await emailRows('allowed_emails', me.email)).toEqual([])
    expect(await emailRows('feature_access', me.email)).toEqual([])
    expect(res.headers()['cache-control']).toBe('no-store')

    // The response expires the auth cookies (the context applies it).
    expect(setCookieNames(res).every((n) => n.startsWith('sb-sportai-auth'))).toBe(true)
    expect(setCookieNames(res).length).toBeGreaterThan(0)
    expect(res.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie').every((h) => /max-age=0/i.test(h.value))).toBe(true)
    expect(await authCookies(context)).toEqual([])

    // Same session again (a client that never saw the answer): the user is already gone, still 200.
    await signIn(context, baseURL!, token)
    const again = await del(context, { confirm: 'DELETE' })
    expect(again.status()).toBe(200)
    const gone = (await again.json()).steps.find((s: { name: string }) => s.name === 'auth_user')
    expect(gone.status).toBe('already_gone')
  })

  test('answers 500 naming the step when the auth user cannot be deleted, then a retry finishes', async ({
    context,
    baseURL,
  }, testInfo) => {
    const token = tokenFor('flaky', testInfo.project.name, testInfo.title)
    await signIn(context, baseURL!, token)
    const me = await identity(token)
    await seedFiles('activities', [`${me.id}/activities/run.fit`])

    const first = await del(context, { confirm: 'DELETE' })
    expect(first.status()).toBe(500)
    const failed = await first.json()
    expect(failed.step).toBe('auth_user')
    expect(JSON.stringify(failed)).not.toContain(me.id)
    expect(JSON.stringify(failed)).not.toContain(me.email)
    expect(await authCookies(context)).not.toEqual([]) // still signed in, so the athlete can retry
    expect(await filesIn('activities')).not.toContain(`${me.id}/activities/run.fit`) // step 3 had run

    const retry = await del(context, { confirm: 'DELETE' })
    expect(retry.status()).toBe(200)
    expect(await authCookies(context)).toEqual([])
  })
})
