import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

const style = 'nextjs-portal { display: none !important }'
const SHOT_DIR = '../docs/pr-screenshots/week-replan'
const SESSION = (n: number) => `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

type Lang = 'en' | 'fr'

/** A preview as the server would send it for `weekStart`: one move (rain), one session made easy (low form). */
function previewFor(weekStart: string, lang: Lang, over: Record<string, unknown> = {}) {
  const en = lang === 'en'
  const day = (n: number) => addDays(weekStart, n)
  return {
    weekStart,
    weekEnd: day(6),
    fromDate: day(2),
    source: 'ai',
    summary: en
      ? 'Rain is forecast (indicative) on Wednesday, so the tempo moves to Friday. Your form is a bit low: the long run becomes easy.'
      : 'De la pluie est prévue (indicatif) mercredi : le tempo passe à vendredi. Votre forme est un peu basse : la sortie longue devient facile.',
    form: { score: 52, label: 'Tired', reasons: [] },
    habits: { reliable: false, reason: 'Not enough history' },
    weather: { available: true, indicative: true, location: 'Paris', days: [] },
    changes: [
      {
        sessionId: SESSION(2),
        change: 'move',
        fromDate: day(2),
        toDate: day(4),
        reason: en
          ? 'Heavy rain is forecast on Wednesday.'
          : 'De fortes pluies sont prévues mercredi.',
        before: {
          sport: 'run',
          sessionType: 'tempo',
          description: null,
          distanceM: 10000,
          durationS: null,
          hrZone: 4,
        },
        after: {
          sport: 'run',
          sessionType: 'tempo',
          description: null,
          distanceM: 10000,
          durationS: null,
          hrZone: 4,
        },
        weather: {
          date: day(4),
          tminC: 11,
          tmaxC: 17,
          precipMm: 0.2,
          precipProbPct: 10,
          windKph: 14,
          known: true,
          runnable: true,
          reasons: [],
        },
      },
      {
        sessionId: SESSION(4),
        change: 'swap_to_easy',
        fromDate: day(5),
        toDate: day(5),
        reason: en
          ? 'Low form: keep the weekend easy.'
          : 'Forme basse : gardez un week-end facile.',
        before: {
          sport: 'run',
          sessionType: 'long run',
          description: null,
          distanceM: 18000,
          durationS: 6480,
          hrZone: 2,
        },
        after: {
          sport: 'run',
          sessionType: 'easy',
          description: null,
          distanceM: 18000,
          durationS: 6480,
          hrZone: 2,
        },
        weather: {
          date: day(5),
          tminC: 12,
          tmaxC: 24,
          precipMm: 6,
          precipProbPct: 80,
          windKph: 22,
          known: true,
          runnable: false,
          reasons: ['heavy_rain'],
        },
      },
    ],
    rejected: [],
    ...over,
  }
}

async function open(page: Page, baseURL: string, project: string, lang: Lang) {
  const context = page.context()
  await signIn(context, baseURL, `e2e-plan-replan-${lang}-${project}`)
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
  await page.goto('/plan')
  await page.addStyleTag({ content: style })
}

async function shot(page: Page, project: string, lang: Lang, name: string) {
  await expectNoHorizontalOverflow(page)
  if (project !== 'mobile-390x844') return
  await page.getByTestId('replan-panel').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${SHOT_DIR}/${project}-${lang}-${name}.png`, style })
}

for (const lang of ['en', 'fr'] as const) {
  const en = lang === 'en'
  const L = {
    button: en ? 'Replan this week' : 'Replanifier cette semaine',
    preview: en ? 'Preview changes' : 'Voir les changements',
    apply: (n: number) => (en ? `Apply ${n} changes` : `Appliquer ${n} changements`),
    retry: en ? 'Try again' : 'Réessayer',
    indicative: en ? 'indicative' : 'indicatif',
  }

  test.describe(`Replan this week (${lang})`, () => {
    test('nothing is proposed unless asked: the button is the only entry point', async ({
      page,
      baseURL,
    }, info) => {
      let calls = 0
      await page.route('**/api/plan/replan', (r) => (calls++, r.fulfill({ json: {} })))
      await open(page, baseURL!, info.project.name, lang)
      await expect(page.getByRole('button', { name: L.button })).toBeVisible()
      await expect(page.getByTestId('replan-panel')).toHaveCount(0)
      expect(calls).toBe(0)
    })

    test('empty state: no change needed', async ({ page, baseURL }, info) => {
      await page.route('**/api/plan/replan', async (r) => {
        const { weekStart } = r.request().postDataJSON() as { weekStart: string }
        await r.fulfill({
          json: previewFor(weekStart, lang, {
            changes: [],
            source: 'fallback',
            summary: en
              ? 'No change needed: your week fits your form and the forecast.'
              : 'Aucun changement nécessaire : votre semaine convient à votre forme et à la prévision.',
            form: { score: 90, label: 'Fresh', reasons: [] },
            weather: { available: false, indicative: true, location: null, days: [] },
          }),
        })
      })
      await open(page, baseURL!, info.project.name, lang)
      await page.getByRole('button', { name: L.button }).click()
      await shot(page, info.project.name, lang, '1-form')
      await page.getByRole('button', { name: L.preview }).click()
      await expect(page.getByTestId('replan-empty')).toBeVisible()
      await expect(page.getByTestId('replan-habits-note')).toBeVisible()
      await expect(page.getByTestId('replan-change')).toHaveCount(0)
      await shot(page, info.project.name, lang, '2-empty')
    })

    test('form, preview with indicative weather and reasons, then apply the chosen changes', async ({
      page,
      baseURL,
    }, info) => {
      let previewBody: Record<string, unknown> | null = null
      let applyBody: { weekStart: string; changes: Record<string, unknown>[] } | null = null
      await page.route('**/api/plan/replan/apply', async (r) => {
        applyBody = r.request().postDataJSON()
        await r.fulfill({
          json: { applied: [{ sessionId: SESSION(2), change: 'move', toDate: 'x' }], rejected: [] },
        })
      })
      await page.route('**/api/plan/replan', async (r) => {
        previewBody = r.request().postDataJSON()
        await r.fulfill({
          json: previewFor((previewBody as { weekStart: string }).weekStart, lang),
        })
      })
      await open(page, baseURL!, info.project.name, lang)
      await page.getByRole('button', { name: L.button }).click()

      // A partial check-in is refused in the browser, before any request.
      await page.getByTestId('replan-mood').getByRole('radio', { name: '2' }).click()
      await page.getByRole('button', { name: L.preview }).click()
      await expect(page.getByTestId('replan-panel').getByRole('alert')).toBeVisible()
      expect(previewBody).toBeNull()

      await page.getByTestId('replan-energy').getByRole('radio', { name: '2' }).click()
      await page.getByTestId('replan-soreness').getByRole('radio', { name: '4' }).click()
      await page.locator('#replan-notes').fill(en ? 'Slept badly' : 'Mal dormi')
      await page.getByRole('button', { name: L.preview }).click()

      await expect(page.getByTestId('replan-change')).toHaveCount(2)
      expect(previewBody).toMatchObject({
        mood: 2,
        energy: 2,
        soreness: 4,
        notes: en ? 'Slept badly' : 'Mal dormi',
      })
      expect((previewBody as unknown as { weekStart: string }).weekStart).toMatch(
        /^\d{4}-\d{2}-\d{2}$/
      )
      // Weather is always labeled indicative.
      await expect(page.getByTestId('replan-weather').first()).toContainText(L.indicative)
      await expect(page.getByTestId('replan-habits-note')).toBeVisible()
      await expect(page.getByTestId('replan-range')).toContainText(
        en ? 'Only the remaining days' : 'Seuls les jours restants'
      )
      await shot(page, info.project.name, lang, '3-preview')
      if (info.project.name === 'mobile-390x844') {
        await page.getByTestId('replan-panel').screenshot({
          path: `../docs/pr-screenshots/weekly-habits-schedule/mobile-390x844-${lang}-remaining-days.png`,
          style,
        })
      }

      // Untick the second change: only the first is applied.
      await page.getByTestId('replan-change').nth(1).getByRole('checkbox').uncheck()
      await page
        .getByRole('button', { name: en ? 'Apply 1 change' : 'Appliquer 1 changement' })
        .click()
      await expect.poll(() => applyBody).not.toBeNull()
      expect(applyBody!.changes).toHaveLength(1)
      expect(applyBody!.changes[0]).toMatchObject({ sessionId: SESSION(2), change: 'move' })
      await expect(page.getByTestId('replan-panel')).toHaveCount(0)
      await expect(
        page
          .getByText(
            en
              ? 'Week updated: 1 changes applied.'
              : 'Semaine mise à jour : 1 changements appliqués.'
          )
          .last()
      ).toBeVisible()
    })

    test('error state: the preview fails, then a retry works', async ({ page, baseURL }, info) => {
      let n = 0
      await page.route('**/api/plan/replan', async (r) => {
        n++
        if (n === 1) return r.fulfill({ status: 500, json: { error: 'api.replanFailed' } })
        const { weekStart } = r.request().postDataJSON() as { weekStart: string }
        return r.fulfill({ json: previewFor(weekStart, lang) })
      })
      await open(page, baseURL!, info.project.name, lang)
      await page.getByRole('button', { name: L.button }).click()
      await page.getByRole('button', { name: L.preview }).click()
      await expect(page.getByTestId('replan-panel').getByRole('alert')).toBeVisible()
      await shot(page, info.project.name, lang, '4-error')
      await page.getByRole('button', { name: L.retry }).click()
      await expect(page.getByTestId('replan-change')).toHaveCount(2)
    })

    test('error state: applying fails and keeps the preview for a retry', async ({
      page,
      baseURL,
    }, info) => {
      let applies = 0
      await page.route('**/api/plan/replan/apply', async (r) => {
        applies++
        if (applies === 1) return r.fulfill({ status: 500, json: {} })
        return r.fulfill({ json: { applied: [{}, {}], rejected: [] } })
      })
      await page.route('**/api/plan/replan', async (r) => {
        const { weekStart } = r.request().postDataJSON() as { weekStart: string }
        await r.fulfill({ json: previewFor(weekStart, lang) })
      })
      await open(page, baseURL!, info.project.name, lang)
      await page.getByRole('button', { name: L.button }).click()
      await page.getByRole('button', { name: L.preview }).click()
      await page.getByRole('button', { name: L.apply(2) }).click()
      await expect(page.getByTestId('replan-panel').getByRole('alert')).toBeVisible()
      await shot(page, info.project.name, lang, '5-apply-error')
      await page.getByRole('button', { name: L.retry }).click()
      await expect(page.getByTestId('replan-panel')).toHaveCount(0)
    })
  })
}
