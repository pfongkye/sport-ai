import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// Route proposal playback: a constant-speed animation of the course by distance (30 s at 1x).
// The SVG fallback (WebGL disabled) is the deterministic target in headless Chromium; the MapLibre
// case runs only when WebGL2 works (PW_WEBGL=1). Set PR_SHOTS_DIR to write screenshots elsewhere.
const SLOW = { timeout: 30_000 }
const style = 'nextjs-portal { display: none !important }'
const tokenFor = (info: TestInfo) => `e2e-route-${info.project.name}-${info.title.replace(/\W+/g, '-')}`
const shot = async (page: Page, info: TestInfo, name: string) => {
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

async function suggest(page: Page, ctx: Parameters<typeof signIn>[0], baseURL: string, info: TestInfo, fr = false) {
  await signIn(ctx, baseURL, tokenFor(info))
  await mockBrowserApis(page)
  await page.goto('/routes')
  await page.waitForLoadState('networkidle')
  await page.getByRole('radio', { name: fr ? 'Un lieu' : 'A place' }).click()
  await page.getByPlaceholder(fr ? 'ex. : Jardin du Luxembourg, Paris' : 'e.g. Hyde Park, London').fill('Bordeaux')
  await page.getByRole('button', { name: fr ? 'Proposer un parcours' : 'Suggest a route' }).click()
  await expect(page.getByTestId('playback-controls').first()).toBeVisible(SLOW)
  await expect(page.getByTestId('svg-track-fallback').or(page.locator('.maplibregl-canvas')).first()).toBeVisible(SLOW)
}

const seconds = (text: string) => text.split(':').reduce((acc, n) => acc * 60 + Number(n), 0)
const dotPos = async (page: Page) => {
  const dot = page.getByTestId('svg-playback-dot')
  return [Number(await dot.getAttribute('cx')), Number(await dot.getAttribute('cy'))]
}
const NOTE = 'Animation of the course, not a prediction'

test.describe('route playback on the SVG fallback', () => {
  test.beforeEach(async ({ page }) => {
    await disableWebGL(page)
  })

  test('renders paused controls and the course-animation label, no autoplay', async ({ page, context, baseURL }, info) => {
    await suggest(page, context, baseURL!, info)
    await expect(page.getByRole('group', { name: 'Course animation' })).toBeVisible()
    await expect(page.getByTestId('playback-note')).toHaveText(NOTE)
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
    await expect(page.getByRole('button', { name: '1x' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '2x' })).toBeVisible()
    await expect(page.getByRole('button', { name: '4x' })).toBeVisible()
    await expect(page.getByTestId('playback-scrubber')).toHaveAttribute('aria-valuetext', '0:00 of 0:30')
    await expect(page.getByTestId('playback-distance')).toHaveText('0.00 km')
    await page.waitForTimeout(1200)
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:00')
    await expectNoHorizontalOverflow(page)
    await shot(page, info, 'route-playback-inline')
  })

  test('play moves the dot with a progressive trail; pause freezes; restart resets', async ({ page, context, baseURL }, info) => {
    await suggest(page, context, baseURL!, info)
    await page.getByRole('button', { name: '4x' }).click()
    const start = await dotPos(page)
    await page.getByRole('button', { name: 'Play' }).click()
    await expect.poll(async () => seconds((await page.getByTestId('playback-elapsed').textContent())!)).toBeGreaterThan(3)
    expect(await dotPos(page)).not.toEqual(start)
    await expect(page.getByTestId('svg-playback-trail')).toBeVisible()
    await page.getByRole('button', { name: 'Pause' }).click()
    const frozen = await page.getByTestId('playback-elapsed').textContent()
    const frozenDot = await dotPos(page)
    await page.waitForTimeout(800)
    await expect(page.getByTestId('playback-elapsed')).toHaveText(frozen!)
    expect(await dotPos(page)).toEqual(frozenDot)
    await expect(page.getByTestId('playback-distance')).not.toHaveText('0.00 km')
    await page.getByRole('button', { name: 'Restart' }).click()
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:00')
    expect(await dotPos(page)).toEqual(start)
  })

  test('keyboard scrubber covers the course by distance and playing to the end stops', async ({ page, context, baseURL }, info) => {
    await suggest(page, context, baseURL!, info)
    const scrubber = page.getByTestId('playback-scrubber')
    await scrubber.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:01')
    await page.keyboard.press('End')
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:30')
    // End of the course: the dot sits on the last point and the distance is the full length.
    const end = page.getByTestId('svg-track-end')
    expect(await dotPos(page)).toEqual([Number(await end.getAttribute('cx')), Number(await end.getAttribute('cy'))])
    await scrubber.fill('27')
    await page.getByRole('button', { name: '4x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:30')
    await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
  })

  test('does not autoplay under prefers-reduced-motion', async ({ page, context, baseURL }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await suggest(page, context, baseURL!, info)
    await page.waitForTimeout(1200)
    await expect(page.getByTestId('playback-elapsed')).toHaveText('0:00')
    await page.getByRole('button', { name: '4x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await expect.poll(async () => seconds((await page.getByTestId('playback-elapsed').textContent())!)).toBeGreaterThan(0)
  })

  test('fullscreen overlay: controls reachable, focus trapped, Escape and Back close, playback continues', async ({ page, context, baseURL }, info) => {
    await suggest(page, context, baseURL!, info)
    await page.getByRole('button', { name: 'View map full screen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Route map' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('playback-controls')).toBeVisible()
    await expect(dialog.getByTestId('playback-note')).toHaveText(NOTE)
    await expect(dialog.getByRole('button', { name: 'Close full screen map' })).toBeFocused()
    await expect(dialog.getByRole('button', { name: 'Fit route to screen' })).toBeVisible()
    // The controls sit inside the viewport (not clipped under the bottom edge).
    const box = (await dialog.getByTestId('playback-controls').boundingBox())!
    const vh = page.viewportSize()!.height
    expect(box.y).toBeGreaterThan(0)
    expect(box.y + box.height).toBeLessThanOrEqual(vh)
    await dialog.getByRole('button', { name: '4x' }).click()
    await dialog.getByRole('button', { name: 'Play' }).click()
    await expect.poll(async () => seconds((await dialog.getByTestId('playback-elapsed').textContent())!)).toBeGreaterThan(2)
    await shot(page, info, 'route-playback-fullscreen-playing')
    await dialog.getByRole('button', { name: 'Pause' }).click()
    // Focus trap: tabbing never leaves the dialog.
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true)
    }
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Shift+Tab')
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'View map full screen' })).toBeFocused()
    // Back button closes too.
    await page.getByRole('button', { name: 'View map full screen' }).click()
    await expect(dialog).toBeVisible()
    await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(/\/routes/)
  })

  test('label and controls are localized in French', async ({ browser, baseURL }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, baseURL, locale: 'fr-FR' })
    const page = await ctx.newPage()
    await disableWebGL(page)
    await suggest(page, ctx, baseURL!, info, true)
    await expect(page.getByTestId('playback-note')).toHaveText('Animation du parcours, pas une prédiction')
    await expect(page.getByRole('button', { name: 'Lecture' })).toBeVisible()
    await expect(page.getByRole('group', { name: 'Animation du parcours' })).toBeVisible()
    await page.getByTestId('playback-scrubber').fill('12')
    await shot(page, info, 'route-playback-label-fr')
    await ctx.close()
  })

  test('screenshot: fallback without WebGL', async ({ page, context, baseURL }, info) => {
    await suggest(page, context, baseURL!, info)
    await page.getByTestId('playback-scrubber').fill('14')
    await expect(page.getByTestId('svg-playback-trail')).toBeVisible()
    await expect(page.getByTestId('svg-track-note')).toBeVisible()
    await shot(page, info, 'route-playback-no-webgl')
  })
})

test.describe('route playback on MapLibre', () => {
  test('controls and dot work when WebGL2 is available', async ({ page, context, baseURL }, info) => {
    await suggest(page, context, baseURL!, info)
    test.skip(!(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))), 'no WebGL2 (run with PW_WEBGL=1)')
    await expect(page.locator('.maplibregl-canvas')).toBeVisible()
    await page.getByRole('button', { name: '4x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await expect.poll(async () => seconds((await page.getByTestId('playback-elapsed').textContent())!)).toBeGreaterThan(2)
    await page.getByRole('button', { name: 'Pause' }).click()
    await page.getByRole('button', { name: 'Restart' }).click()
    await page.getByTestId('playback-scrubber').fill('12')
    await page.waitForTimeout(800)
    await shot(page, info, 'route-playback-webgl')
  })
})
