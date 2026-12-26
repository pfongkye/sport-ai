import { test, expect, type Locator, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

/**
 * Activity detail charts: no focus box after a tap (any focused element inside a chart), a visible
 * ring for keyboard focus, and the pace chart's "hide paces slower than" slider. The `e2e-gps-stops-`
 * stub run has paces from 4:40 to 5:29 /km and two stops (2500 and 10000 s/km).
 */
const SHOTS = 'docs/pr-screenshots/activity-pace-filter'
const style = 'nextjs-portal { display: none !important }'
const ACTIVITY = '00000000-0000-4000-8000-000000000101'

// The map is not under test. With WebGL on, maplibre-gl >= 6.16 starts two workers for the same script and
// Playwright never sees the second request finish, so waitForLoadState('networkidle') times out. The SVG
// fallback track has no worker (same trick as activity-map-fullscreen.spec.ts).
const disableWebGL = (page: Page) =>
  page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
      return (original as (...a: unknown[]) => unknown).call(this, type, ...rest)
    } as typeof original
  })

test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  await disableWebGL(page)
  await signIn(context, baseURL!, `e2e-gps-stops-${testInfo.project.name}-${testInfo.titlePath.join('-').replace(/\W+/g, '-')}`)
  await mockBrowserApis(page)
})

const paceChart = (page: Page) =>
  page.locator('div', { has: page.getByTestId('pace-filter') }).filter({ has: page.locator('svg.recharts-surface') }).last()

/** Y axis tick labels of a chart, as seconds per km. */
async function yTicksSeconds(chart: Locator): Promise<number[]> {
  const texts = await chart.locator('.recharts-yAxis-tick-labels .recharts-cartesian-axis-tick-value').allTextContents()
  return texts.map((t) => {
    const [m, s] = t.trim().split(':').map(Number)
    return m * 60 + s
  })
}

/** Tap on touch projects, click on desktop: both are pointer focus. */
async function press(page: Page, x: number, y: number, touch: boolean) {
  if (touch) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
}

for (const locale of ['en', 'fr'] as const) {
  const L = locale === 'en'
  test.describe(locale, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      if (!L) await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    })

    test('a tap on a chart draws no focus box; keyboard focus keeps a ring', async ({ page }, testInfo) => {
      const touch = testInfo.project.name.startsWith('mobile')
      await page.goto(`/activities/${ACTIVITY}`)
      await page.waitForLoadState('networkidle')
      const chart = paceChart(page)
      await chart.scrollIntoViewIfNeeded()
      // Tap ON the drawn line: the nearest focusable ancestor of the touched path is an inner
      // g.recharts-zIndex-layer_* (tabindex -1), the element that showed the box on Android.
      const point = await chart.locator('path.recharts-line-curve').first().evaluate((el) => {
        const path = el as SVGPathElement
        const p = path.getPointAtLength(path.getTotalLength() * 0.3)
        const m = path.getScreenCTM()!
        return { x: p.x * m.a + p.y * m.c + m.e, y: p.x * m.b + p.y * m.d + m.f }
      })
      await press(page, point.x, point.y, touch)
      // Recharts moves focus to an inner layer group shortly after the press: wait for it.
      await page.waitForTimeout(400)
      // Whatever Recharts focused (the svg or one of its tabindex -1 layer groups) has no outline.
      const focused = await page.evaluate(() => {
        const a = document.activeElement as Element
        return { cls: a.getAttribute('class'), inChart: !!a.closest('.recharts-wrapper'), outline: getComputedStyle(a).outlineStyle }
      })
      expect(focused.inChart).toBe(true)
      expect(focused.outline).toBe('none')
      await page.screenshot({ path: `../${SHOTS}/${testInfo.project.name}-${locale}-tap.png`, style })

      // Keyboard: the slider is right after the pace chart; Shift+Tab from it reaches the chart svg.
      await chart.getByRole('slider').focus()
      await page.keyboard.press('Shift+Tab')
      const ring = await page.evaluate(() => {
        const a = document.activeElement as Element
        return { cls: a.getAttribute('class'), fv: a.matches(':focus-visible'), outline: getComputedStyle(a).outlineStyle }
      })
      expect(ring.cls).toContain('recharts-surface')
      expect(ring.fv).toBe(true)
      expect(ring.outline).toBe('solid')
    })

    test('the slider hides paces slower than the limit and the axis refits', async ({ page }, testInfo) => {
      const project = testInfo.project.name
      await page.goto(`/activities/${ACTIVITY}`)
      await page.waitForLoadState('networkidle')
      const chart = paceChart(page)
      const slider = chart.getByRole('slider', { name: L ? 'Hide paces slower than' : 'Masquer les allures plus lentes que' })
      await chart.scrollIntoViewIfNeeded()

      // Default: no limit, the stops stretch the axis far beyond 30:00 /km.
      await expect(slider).toHaveAttribute('aria-valuetext', L ? 'No limit' : 'Aucune limite')
      expect(Math.max(...(await yTicksSeconds(chart)))).toBeGreaterThan(1800)
      await expectNoHorizontalOverflow(page)
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-1-no-limit.png`, style })

      // 5:00 /km: everything slower is hidden and the axis fits the remaining paces.
      await slider.fill('300')
      await expect(slider).toHaveAttribute('aria-valuetext', '5:00 /km')
      const note = chart.getByText(L ? /Paces slower than 5:00 \/km are hidden/ : /Les allures plus lentes que 5:00 \/km sont masquées/)
      await expect(note).toBeVisible()
      await expect(note).toContainText(L ? '% of the points' : '% des points')
      await expect.poll(async () => Math.max(...(await yTicksSeconds(chart)))).toBeLessThanOrEqual(300)
      // The axis fits the running paces (4:40 to 5:00), not 0:00 to 5:00.
      expect(Math.min(...(await yTicksSeconds(chart)))).toBeGreaterThanOrEqual(240)
      await slider.blur() // fill() focuses like a keyboard would; a finger drag shows no ring
      await page.screenshot({ path: `../${SHOTS}/${project}-${locale}-2-limit-5-00.png`, style })

      // Keyboard: one step slower is 5:05.
      await slider.focus()
      await page.keyboard.press('ArrowRight')
      await expect(slider).toHaveAttribute('aria-valuetext', '5:05 /km')

      // The last stop removes the limit again.
      await slider.fill(await slider.getAttribute('max') as string)
      await expect(slider).toHaveAttribute('aria-valuetext', L ? 'No limit' : 'Aucune limite')
      expect(Math.max(...(await yTicksSeconds(chart)))).toBeGreaterThan(1800)
    })
  })
}

test('runs with a constant pace show no slider', async ({ page, context, baseURL }) => {
  await context.clearCookies()
  await signIn(context, baseURL!, 'e2e-gps-constant-pace')
  await page.goto(`/activities/${ACTIVITY}`)
  await page.waitForLoadState('networkidle')
  await expect(page.getByText('Pace', { exact: true }).first()).toBeVisible()
  await expect(page.locator('svg.recharts-surface').nth(1)).toBeVisible()
  await expect(page.getByTestId('pace-filter')).toHaveCount(0)
})
