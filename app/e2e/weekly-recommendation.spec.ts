import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/weekly-habits-schedule'
const SESSION = '00000000-0000-4000-8000-000000000302'

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

type Lang = 'en' | 'fr'

/** Monday of the current week in the browser's zone, as the plan page computes it. */
async function currentMonday(page: Page) {
  return page.evaluate(() => {
    const d = new Date()
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const dt = new Date(`${iso}T00:00:00Z`)
    const back = (dt.getUTCDay() + 6) % 7
    return new Date(dt.getTime() - back * 86400000).toISOString().slice(0, 10)
  })
}

function previewFor(weekStart: string, lang: Lang) {
  const en = lang === 'en'
  const day = (n: number) => addDays(weekStart, n)
  const targets = {
    sport: 'run',
    sessionType: 'tempo',
    description: null,
    distanceM: 10000,
    durationS: null,
    hrZone: 4,
  }
  return {
    weekStart,
    weekEnd: day(6),
    fromDate: day(2),
    source: 'ai',
    summary: en
      ? 'Rain on Wednesday: the tempo moves to Friday.'
      : 'Pluie mercredi : le tempo passe à vendredi.',
    form: { score: 70, label: 'Optimal', reasons: [] },
    habits: { reliable: true, reason: null },
    weather: { available: true, indicative: true, location: 'Paris', days: [] },
    changes: [
      {
        sessionId: SESSION,
        change: 'move',
        fromDate: day(2),
        toDate: day(4),
        reason: en
          ? 'Heavy rain is forecast on Wednesday.'
          : 'De fortes pluies sont prévues mercredi.',
        before: targets,
        after: targets,
        weather: null,
      },
    ],
    rejected: [],
  }
}

async function open(page: Page, baseURL: string, project: string, lang: Lang) {
  const context = page.context()
  await signIn(context, baseURL, `e2e-plan-weekly-reco-${lang}-${project}`)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
}

for (const lang of ['en', 'fr'] as const) {
  const en = lang === 'en'
  const ready = en
    ? 'Your weekly recommendation is ready'
    : 'Votre recommandation de la semaine est prête'

  test.describe(`Weekly recommendation (${lang})`, () => {
    test('banner, review opens the stored preview, apply goes through the normal flow', async ({
      page,
      baseURL,
    }, info) => {
      let seenPosts = 0
      let applyBody: { weekStart: string; changes: Record<string, unknown>[] } | null = null
      await open(page, baseURL!, info.project.name, lang)
      const monday = await (async () => {
        await page.goto('/login')
        return currentMonday(page)
      })()
      await page.route('**/api/plan/replan/recommendation', async (r) => {
        if (r.request().method() === 'POST') {
          seenPosts++
          return r.fulfill({ json: { ok: true } })
        }
        return r.fulfill({
          json: { run: { weekStart: monday, preview: previewFor(monday, lang), seen: false } },
        })
      })
      await page.route('**/api/plan/replan/apply', async (r) => {
        applyBody = r.request().postDataJSON()
        await r.fulfill({
          json: { applied: [{ sessionId: SESSION, change: 'move', toDate: 'x' }], rejected: [] },
        })
      })
      await page.goto('/plan')
      await page.addStyleTag({ content: style })

      const banner = page.getByTestId('weekly-recommendation')
      await expect(banner).toContainText(ready)
      await expectNoHorizontalOverflow(page)
      if (info.project.name === 'mobile-390x844') {
        await banner.scrollIntoViewIfNeeded()
        await page.screenshot({
          path: `${SHOT_DIR}/${info.project.name}-${lang}-banner.png`,
          style,
        })
      }

      await banner.getByRole('button', { name: en ? 'Review' : 'Examiner' }).click()
      await expect(page.getByTestId('replan-change')).toHaveCount(1)
      await expect.poll(() => seenPosts).toBe(1)
      await expectNoHorizontalOverflow(page)
      if (info.project.name === 'mobile-390x844') {
        await page.getByTestId('replan-panel').scrollIntoViewIfNeeded()
        await page.screenshot({
          path: `${SHOT_DIR}/${info.project.name}-${lang}-review.png`,
          style,
        })
      }

      await page
        .getByRole('button', { name: en ? 'Apply 1 change' : 'Appliquer 1 changement' })
        .click()
      await expect.poll(() => applyBody).not.toBeNull()
      expect(applyBody!.weekStart).toBe(monday)
      expect(applyBody!.changes[0]).toMatchObject({ sessionId: SESSION, change: 'move' })
    })

    test('no banner when the recommendation was already seen or there is none', async ({
      page,
      baseURL,
    }, info) => {
      await open(page, baseURL!, info.project.name, lang)
      await page.goto('/login')
      const monday = await currentMonday(page)
      let call = 0
      await page.route('**/api/plan/replan/recommendation', (r) => {
        call++
        return r.fulfill({
          json:
            call === 1
              ? { run: { weekStart: monday, preview: previewFor(monday, lang), seen: true } }
              : { run: null },
        })
      })
      await page.goto('/plan')
      await expect(
        page.getByRole('button', { name: en ? 'Replan this week' : 'Replanifier cette semaine' })
      ).toBeVisible()
      await expect.poll(() => call).toBeGreaterThan(0)
      await expect(page.getByTestId('weekly-recommendation')).toHaveCount(0)
    })
  })
}
