import { test, expect, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'
import { buildRunSeries } from '../src/lib/ai/analyst/series'
import { syntheticRun } from '../src/lib/ai/analyst/__fixtures__/synthetic-run'
import { buildComparison } from '../src/lib/activities/compare/build'
import type { RunRecord } from '../src/lib/ai/analyst/load'

/**
 * Compare button on a run, the picker, and the comparison page. The API routes are mocked with the
 * real builder (buildComparison) fed with synthetic runs, so the page shows exactly what the server
 * would return. No request to /api/ai may happen: the comparison never calls a model.
 */

const SHOTS = 'docs/pr-screenshots/activity-compare'
const style = 'nextjs-portal { display: none !important }'
const id = (n: number) => `00000000-0000-4000-8000-0000000002${String(n).padStart(2, '0')}`
const REF = '00000000-0000-4000-8000-000000000101' // a run in the stub fixtures

const rec = (rid: string, date: string, distanceM: number, durationS: number): RunRecord => ({
  id: rid,
  startedAt: `${date}T08:00:00.000Z`,
  localDate: date,
  localTime: '08:00',
  distanceM,
  durationS,
  avgHrBpm: 150,
  name: null,
  laps: [1, 2, 3].map((n) => ({ lapIndex: n, startTimeS: (n - 1) * 300, durationS: 1000 / (distanceM / durationS), distanceM: 1000 })),
})

function run(rid: string, date: string, speed: number, hr: number) {
  const seconds = 3000 / speed
  const r = syntheticRun([{ seconds, speed, hr }])
  return { run: rec(rid, date, 3000, seconds), series: buildRunSeries({ latlng: r.latlng, heartrate: r.heartrate, altitude: r.altitude })! }
}

const payload = (locale: 'en' | 'fr') =>
  buildComparison([run(REF, '2026-05-01', 5, 150), run(id(1), '2026-05-08', 4.5, 156), run(id(2), '2026-05-15', 4, 162)], { units: 'metric', locale })

const candidate = (n: number, similar: boolean) => ({
  id: id(n),
  date: `2026-04-${String(n).padStart(2, '0')}`,
  time: '08:00',
  name: `Morning run ${n}`,
  distanceM: similar ? 3000 : 12000,
  durationS: similar ? 700 : 3900,
  avgPaceSPerKm: similar ? 233 : 325,
  hasLaps: true,
  similar,
})
const CANDIDATES = [1, 2, 3, 4, 5, 6, 7].map((n) => candidate(n, n <= 3))

let aiRequests: string[] = []
let pageErrors: string[] = []

test.beforeEach(async ({ context, page, baseURL }) => {
  await signIn(context, baseURL!)
  await mockBrowserApis(page)
  aiRequests = []
  pageErrors = []
  page.on('request', (r) => {
    if (/\/api\/ai\//.test(r.url())) aiRequests.push(r.url())
  })
  page.on('pageerror', (e) => pageErrors.push(e.message))
})
test.afterEach(() => {
  expect(aiRequests, 'the comparison must not call the AI').toEqual([])
  expect(pageErrors, 'runtime errors in the page').toEqual([])
})

async function mockCompareApi(page: Page, locale: 'en' | 'fr') {
  await page.route(/\/api\/activities\/compare\/candidates/, (r) =>
    r.fulfill({ json: { reference: { ...candidate(1, false), id: REF, name: null }, candidates: CANDIDATES } })
  )
  await page.route(/\/api\/activities\/compare\?/, (r) => r.fulfill({ json: payload(locale) }))
}

async function shot(page: Page, project: string, locale: string, name: string) {
  await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-${name}.png`, style })
}

for (const locale of ['en', 'fr'] as const) {
  const L = locale === 'en'
  test.describe(locale, () => {
    test.beforeEach(async ({ context, page, baseURL }) => {
      if (!L) await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
      await mockCompareApi(page, locale)
    })

    test('the run page offers Compare, the picker lists similar runs first and caps the choice', async ({ page }, testInfo) => {
      const project = testInfo.project.name
      await page.goto(`/activities/${REF}`)
      await page.waitForLoadState('networkidle')
      await page.getByTestId('compare-open').click()
      const picker = page.getByTestId('compare-picker')
      await expect(picker).toBeVisible()
      await expect(picker.getByTestId('compare-candidate')).toHaveCount(7)
      // Similar distance group comes first.
      const headings = await picker.locator('h3').allTextContents()
      expect(headings).toEqual(L ? ['Similar distance', 'Other runs'] : ['Distance proche', 'Autres sorties'])
      await shot(page, project, locale, 'picker')

      // Search by name.
      await picker.getByRole('searchbox').fill('run 5')
      await expect(picker.getByTestId('compare-candidate')).toHaveCount(1)
      await picker.getByRole('searchbox').fill('')

      // Up to 5 runs: the rest are disabled with a hint.
      const boxes = picker.getByTestId('compare-candidate')
      for (let i = 0; i < 5; i++) await boxes.nth(i).check({ force: true })
      await expect(boxes.nth(5)).toBeDisabled()
      await expect(boxes.nth(6)).toBeDisabled()
      await expect(page.getByTestId('compare-picker-count')).toContainText(L ? 'Limit reached' : 'Limite atteinte')
      await shot(page, project, locale, 'picker-limit')
      await boxes.nth(4).uncheck({ force: true })
      await boxes.nth(3).uncheck({ force: true })
      await expect(boxes.nth(5)).toBeEnabled()
      await page.getByTestId('compare-picker-go').click()
      await expect(page).toHaveURL(new RegExp(`/activities/compare\\?ids=${REF},${id(1)},${id(2)},${id(3)}$`))
      await expect(page.getByTestId('compare-page')).toBeVisible()
    })

    test('the comparison page shows tabs and charts for three runs', async ({ page }, testInfo) => {
      const project = testInfo.project.name
      await page.goto(`/activities/compare?ids=${REF},${id(1)},${id(2)}`)
      const view = page.getByTestId('compare-page')
      await expect(view).toBeVisible()
      await expect(page.getByTestId('compare-runs').locator('li')).toHaveCount(3)
      await expectNoHorizontalOverflow(page)

      const tabs = page.getByRole('tab')
      await expect(tabs).toHaveCount(5)
      // Summary: chart-less table.
      await expect(view.getByTestId('analyst-table')).toBeVisible()
      await shot(page, project, locale, 'summary')

      // Splits: chart first, runs can be hidden but one stays.
      await tabs.nth(1).click()
      await expect(view.getByTestId('analyst-chart')).toBeVisible()
      await expect(view.getByTestId('analyst-chart').locator('svg.recharts-surface').first()).toBeVisible()
      const toggles = view.getByRole('button', { name: L ? /Show or hide/ : /Afficher ou masquer/ })
      await toggles.nth(1).click()
      await expect(toggles.nth(1)).toHaveAttribute('aria-pressed', 'false')
      await expectNoHorizontalOverflow(page)
      await shot(page, project, locale, 'splits')

      // Laps.
      await tabs.nth(2).click()
      await expect(view.getByTestId('analyst-table')).toBeVisible()

      // Fastest segment with a length selector.
      await tabs.nth(3).click()
      const lengths = view.getByRole('group', { name: L ? 'Segment length' : 'Longueur du tronçon' }).getByRole('button')
      await expect(lengths.first()).toBeVisible()
      expect(await lengths.count()).toBeGreaterThan(1)
      await lengths.nth(1).click()
      await expect(lengths.nth(1)).toHaveAttribute('aria-pressed', 'true')
      await expect(view.getByTestId('analyst-chart')).toBeVisible()
      await shot(page, project, locale, 'fastest')

      // Curves: pace, heart rate, elevation and the gap to the reference.
      await tabs.nth(4).click()
      const curves = view.getByTestId('compare-curves')
      await expect(curves).toBeVisible()
      await expect(view.getByTestId('compare-curve-main')).toHaveAttribute('data-metric', 'pace')
      await expect(view.getByTestId('compare-curve-main').locator('.recharts-line')).toHaveCount(3)
      await expect(view.getByTestId('compare-curve-gap').locator('.recharts-line')).toHaveCount(3)
      await expectNoHorizontalOverflow(page)
      await shot(page, project, locale, 'curves-pace')
      await curves.getByRole('button', { name: L ? 'Heart rate' : 'Fréquence cardiaque', exact: true }).click()
      await expect(view.getByTestId('compare-curve-main')).toHaveAttribute('data-metric', 'hr')
      await shot(page, project, locale, 'curves-hr')
      await curves.getByRole('button', { name: L ? /Show or hide/ : /Afficher ou masquer/ }).nth(2).click()
      await expect(view.getByTestId('compare-curve-main').locator('.recharts-line')).toHaveCount(2)
    })

    test('chart: no focus box after a tap, the tooltip closes on a press outside, keyboard focus stays visible', async ({ page }, testInfo) => {
      const project = testInfo.project.name
      await page.goto(`/activities/compare?ids=${REF},${id(1)},${id(2)}`)
      const view = page.getByTestId('compare-page')
      await page.getByRole('tab').nth(1).click()
      const chart = view.getByTestId('analyst-chart')
      await expect(chart).toBeVisible()
      await chart.scrollIntoViewIfNeeded()
      const box = (await chart.boundingBox())!
      const tooltip = chart.locator('.recharts-tooltip-wrapper')
      const tooltipShown = () => tooltip.evaluate((el) => getComputedStyle(el).visibility === 'visible')

      // Tap the plot: the tooltip opens and the chart shows no outline.
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4)
      await expect.poll(tooltipShown).toBe(true)
      const outline = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle)
      expect(outline).toBe('none')
      await shot(page, project, locale, 'chart-tap')

      // A press outside the chart closes the tooltip.
      await page.getByTestId('compare-runs').click()
      await expect.poll(tooltipShown).toBe(false)
      await shot(page, project, locale, 'chart-tooltip-closed')

      // Touching the chart again brings it back; Escape closes it.
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4)
      await expect.poll(tooltipShown).toBe(true)
      await page.keyboard.press('Escape')
      await expect.poll(tooltipShown).toBe(false)

      // Keyboard focus keeps a visible ring.
      await page.getByTestId('compare-runs').click()
      await chart.locator('svg.recharts-surface').first().focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      const ring = await page.evaluate(() => {
        const a = document.activeElement as Element
        return { cls: a.getAttribute('class'), style: getComputedStyle(a).outlineStyle, fv: a.matches(':focus-visible') }
      })
      expect(ring.cls).toContain('recharts-surface')
      expect(ring.fv).toBe(true)
      expect(ring.style).not.toBe('none')
    })

    test('runs can be added or removed from the comparison page', async ({ page }) => {
      await page.goto(`/activities/compare?ids=${REF},${id(1)},${id(2)}`)
      await page.waitForLoadState('networkidle')
      await page.getByTestId('compare-edit').click()
      const picker = page.getByTestId('compare-picker')
      const boxes = picker.getByTestId('compare-candidate')
      await expect(boxes).toHaveCount(7)
      await expect(boxes.nth(0)).toBeChecked()
      await expect(boxes.nth(1)).toBeChecked()
      await expect(page.getByTestId('compare-picker-count')).toContainText(L ? '2 of 5 selected' : '2 sur 5 sélectionnées')
      await boxes.nth(0).uncheck({ force: true })
      await boxes.nth(2).check({ force: true })
      await page.getByTestId('compare-picker-go').click()
      await expect(page).toHaveURL(new RegExp(`ids=${REF},${id(2)},${id(3)}$`))
    })
  })
}

test('invalid ids give a not found page', async ({ page }) => {
  const res = await page.goto(`/activities/compare?ids=${REF}`)
  expect(res?.status()).toBe(404)
})
