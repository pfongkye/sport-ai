import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// Activity playback. The SVG fallback (WebGL disabled) is the deterministic target in headless
// Chromium; the MapLibre case runs only when WebGL2 works (PW_WEBGL=1, see playwright.config.ts).
// The `e2e-gps-` stub activity is 60 points over 2950 s (49:10) with heart rate 120..179 and pace 300.
// Set PR_SHOTS_DIR to write screenshots somewhere else (used for the PR images).
const ACTIVITY_ID = '00000000-0000-4000-8000-000000000101'
const SLOW = { timeout: 30_000 }
const style = 'nextjs-portal { display: none !important }'
const tokenFor = (info: TestInfo, prefix = 'e2e-gps') => `${prefix}-${info.project.name}-${info.title.replace(/\W+/g, '-')}`
const shot = async (page: Page, info: TestInfo, name: string) => {
  const controls = page.getByTestId('playback-controls')
  if (await controls.count()) await controls.scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  await page.screenshot({
    path: process.env.PR_SHOTS_DIR
      ? `${process.env.PR_SHOTS_DIR}/${info.project.name}-${name}.png`
      : `e2e-screenshots/${info.project.name}/${name}.png`,
    style,
  })
}

const disableWebGL = (page: Page) =>
  page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
      return (original as (...a: unknown[]) => unknown).call(this, type, ...rest)
    } as typeof original
  })

async function open(page: Page, ctx: Parameters<typeof signIn>[0], baseURL: string, info: TestInfo, prefix?: string) {
  await signIn(ctx, baseURL, tokenFor(info, prefix))
  await mockBrowserApis(page)
  await page.goto(`/activities/${ACTIVITY_ID}`)
}

/** The map (client-only, ssr:false) mounts after hydration; controls are server-rendered earlier and ignore input until then. */
async function hydrated(page: Page) {
  await expect(page.getByTestId('playback-controls')).toBeVisible(SLOW)
  await expect(page.getByTestId('svg-track-fallback')).toBeVisible(SLOW)
}

/** Seconds from an "m:ss" or "h:mm:ss" readout. */
const seconds = (text: string) => text.split(':').reduce((acc, n) => acc * 60 + Number(n), 0)
const elapsed = async (page: Page) => seconds((await page.getByTestId('playback-elapsed').textContent())!)
const dotPos = async (page: Page) => {
  const dot = page.getByTestId('svg-playback-dot')
  return [Number(await dot.getAttribute('cx')), Number(await dot.getAttribute('cy'))]
}

test.describe('activity playback on the SVG fallback', () => {
  test.beforeEach(async ({ page }) => {
    await disableWebGL(page)
  })

  test('renders controls paused at the start, with no autoplay', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await hydrated(page)
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Restart' })).toBeVisible()
    // 2950 s run: chips 60x / 150x / 300x (replay about 49 s / 20 s / 10 s), the middle one selected.
    await expect(page.getByRole('button', { name: '60x' })).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByRole('button', { name: '150x' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '300x' })).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByRole('button', { name: '60x' })).toContainText('~49 s')
    await expect(page.getByRole('button', { name: '150x' })).toContainText('~20 s')
    await expect(page.getByRole('button', { name: '300x' })).toContainText('~10 s')
    await expect(page.getByRole('button', { name: '1x', exact: true })).toHaveCount(0)
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:00')
    await expect(page.getByTestId('playback-distance')).toHaveText('0.00 km')
    await expect(page.getByTestId('playback-hr')).toHaveText('120 bpm')
    await expect(page.getByTestId('playback-pace')).toHaveText('5:00 /km')
    await expect(page.getByTestId('playback-scrubber')).toHaveAttribute('aria-valuetext', '0:00 of 49:10')
    await page.waitForTimeout(1200)
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:00')
    await expectNoHorizontalOverflow(page)
    await shot(page, info, 'playback-default')
  })

  test('play advances the readout and moves the dot; pause stops it', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await hydrated(page)
    await page.getByRole('button', { name: '60x' }).click()
    await expect(page.getByRole('button', { name: '60x' })).toHaveAttribute('aria-pressed', 'true')
    const start = await dotPos(page)
    await page.getByRole('button', { name: 'Play' }).click()
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
    await expect.poll(() => elapsed(page)).toBeGreaterThan(10)
    expect(await dotPos(page)).not.toEqual(start)
    await expect(page.getByTestId('svg-playback-trail')).toBeVisible()
    await page.getByRole('button', { name: 'Pause' }).click()
    const frozen = await elapsed(page)
    const frozenDot = await dotPos(page)
    await page.waitForTimeout(800)
    expect(await elapsed(page)).toBe(frozen)
    expect(await dotPos(page)).toEqual(frozenDot)
    await expect(page.getByTestId('playback-distance')).not.toHaveText('0.00 km')
    await shot(page, info, 'playback-playing')
  })

  test('keyboard scrubbing, speed buttons and restart', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await hydrated(page)
    const scrubber = page.getByTestId('playback-scrubber')
    await scrubber.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:01')
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:02')
    await page.keyboard.press('End')
    await expect(page.getByTestId('playback-elapsed')).toHaveText('49:10')
    await expect(scrubber).toHaveAttribute('aria-valuetext', '49:10 of 49:10')
    // Mid-way: the dot is somewhere other than the start and the trail exists.
    await scrubber.fill('1475')
    await expect(page.getByTestId('playback-elapsed')).toHaveText('24:35')
    await expect(page.getByTestId('svg-playback-trail')).toBeVisible()
    await expect(page.getByTestId('playback-hr')).toHaveText('150 bpm')
    await page.getByRole('button', { name: '300x' }).click()
    await expect(page.getByRole('button', { name: '300x' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '150x' })).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('button', { name: 'Restart' }).click()
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:00')
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
    await expect(scrubber).toHaveValue('0')
  })

  test('playing to the end stops at the full duration', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await hydrated(page)
    await page.getByTestId('playback-scrubber').fill('2900')
    await page.getByRole('button', { name: '60x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await expect(page.getByTestId('playback-elapsed')).toHaveText('49:10')
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
  })

  test('the default replay reaches the end in under 30 s', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await hydrated(page)
    await page.getByRole('button', { name: 'Play' }).click()
    await expect(page.getByTestId('playback-elapsed')).toHaveText('49:10', { timeout: 30_000 })
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
  })

  test('does not autoplay under prefers-reduced-motion and only plays on request', async ({ page, context, baseURL }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(page, context, baseURL!, info)
    await hydrated(page)
    await page.waitForTimeout(1200)
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:00')
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
    await page.getByRole('button', { name: '60x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await expect.poll(() => elapsed(page)).toBeGreaterThan(0)
  })

  test('is localized in French', async ({ browser, baseURL }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, baseURL, locale: 'fr-FR' })
    const page = await ctx.newPage()
    await disableWebGL(page)
    await open(page, ctx, baseURL!, info)
    await hydrated(page)
    await expect(page.getByRole('button', { name: 'Lecture' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Recommencer' })).toBeVisible()
    await expect(page.getByTestId('playback-scrubber')).toHaveAttribute('aria-valuetext', '0:00 sur 49:10')
    await expect(page.getByRole('button', { name: '60x' })).toContainText('~49 s')
    await expect(page.getByRole('button', { name: '150x' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '150x' })).toContainText('~20 s')
    await page.getByRole('button', { name: '150x' }).click()
    await page.getByRole('button', { name: 'Lecture' }).click()
    await expect.poll(() => elapsed(page)).toBeGreaterThan(5)
    await page.getByRole('button', { name: 'Pause' }).click()
    await shot(page, info, 'playback-fr')
    await ctx.close()
  })

  test('short run gets slower chips and long run faster ones (default is the middle chip)', async ({ page, context, baseURL }, info) => {
    // 590 s: 10x / 30x / 60x. The default 30x ends in about 20 s.
    await open(page, context, baseURL!, info, 'e2e-gps-short')
    await hydrated(page)
    await expect(page.getByRole('button', { name: '10x' })).toContainText('~59 s')
    await expect(page.getByRole('button', { name: '30x' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '30x' })).toContainText('~20 s')
    await expect(page.getByRole('button', { name: '60x' })).toContainText('~10 s')
    await expect(page.getByTestId('playback-scrubber')).toHaveAttribute('aria-valuetext', '0:00 of 9:50')
    await shot(page, info, 'playback-short-run')
    // 10620 s: 200x / 500x / 1000x, the default replays in about 21 s.
    await signIn(context, baseURL!, tokenFor(info, 'e2e-gps-long'))
    await page.goto(`/activities/${ACTIVITY_ID}`)
    await hydrated(page)
    await expect(page.getByRole('button', { name: '500x' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '500x' })).toContainText('~21 s')
    await expect(page.getByRole('button', { name: '1000x' })).toContainText('~11 s')
    await expect(page.getByRole('button', { name: '200x' })).toContainText('~53 s')
    await expect(page.getByTestId('playback-scrubber')).toHaveAttribute('aria-valuetext', '0:00 of 2:57:00')
    await shot(page, info, 'playback-long-run')
  })

  test('chart playhead follows the scrubber and shows the value at that point', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await hydrated(page)
    const hrValue = page.getByTestId('chart-playhead-value').first()
    const line = page.locator('.chart-playhead').first()
    await expect(hrValue).toHaveText('120 bpm')
    await expect(line).toBeAttached()
    const x0 = (await line.locator('line').first().getAttribute('x1'))!
    await page.getByTestId('playback-scrubber').fill('1475')
    await expect(hrValue).toHaveText('150 bpm')
    await expect.poll(async () => line.locator('line').first().getAttribute('x1')).not.toBe(x0)
    const x1 = Number(await line.locator('line').first().getAttribute('x1'))
    await page.getByTestId('playback-scrubber').fill('2950')
    await expect(hrValue).toHaveText('179 bpm')
    expect(Number(await line.locator('line').first().getAttribute('x1'))).toBeGreaterThan(x1)
    await page.getByTestId('playback-scrubber').fill('1475')
    await expect(hrValue).toHaveText('150 bpm')
    await page.locator('.recharts-wrapper').first().scrollIntoViewIfNeeded()
    await shot(page, info, 'chart-playhead')
  })

  test('chart playhead moves while playing', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await hydrated(page)
    const hrValue = page.getByTestId('chart-playhead-value').first()
    await page.getByRole('button', { name: '60x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await expect.poll(async () => Number((await hrValue.textContent())!.split(' ')[0]), { timeout: 15_000 }).toBeGreaterThan(122)
    await page.getByRole('button', { name: 'Pause' }).click()
  })

  test('shows no map or playback UI for an activity without GPS', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info, 'e2e-nogps')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible(SLOW)
    await expect(page.getByTestId('playback-controls')).toHaveCount(0)
    await expect(page.getByTestId('svg-track-fallback')).toHaveCount(0)
    await shot(page, info, 'playback-no-gps')
  })

  test('fallback screenshot while paused mid-way', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await hydrated(page)
    await page.getByTestId('playback-scrubber').fill('1800')
    await expect(page.getByTestId('svg-playback-trail')).toBeVisible()
    await expect(page.getByTestId('svg-track-note')).toBeVisible()
    await shot(page, info, 'playback-svg-fallback')
  })
})

test.describe('activity playback on MapLibre', () => {
  test('controls and dot work when WebGL2 is available', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await expect(page.getByTestId('playback-controls')).toBeVisible(SLOW)
    test.skip(!(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))), 'no WebGL2 (run with PW_WEBGL=1)')
    await expect(page.locator('.maplibregl-canvas')).toBeVisible()
    await page.getByRole('button', { name: '60x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await expect.poll(() => page.getByTestId('playback-elapsed').textContent().then((t) => seconds(t!))).toBeGreaterThan(5)
    await page.getByRole('button', { name: 'Pause' }).click()
    // Software WebGL is slow, so the frame guard may have dropped the trail: restart re-arms it.
    await page.getByRole('button', { name: 'Restart' }).click()
    await page.getByTestId('playback-scrubber').fill('1500')
    await page.locator('.maplibregl-canvas').scrollIntoViewIfNeeded()
    await page.waitForTimeout(800)
    await shot(page, info, 'playback-webgl')
  })
})
