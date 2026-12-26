import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// Full-screen overlay of the activity map (same behaviour as the route proposal map). The SVG
// fallback (WebGL disabled) is the deterministic target; the MapLibre case needs PW_WEBGL=1.
// Set PR_SHOTS_DIR to write screenshots somewhere else (used for the PR images).
const ACTIVITY_ID = '00000000-0000-4000-8000-000000000101'
const SLOW = { timeout: 30_000 }
const style = 'nextjs-portal { display: none !important }'
const tokenFor = (info: TestInfo) => `e2e-gps-${info.project.name}-${info.title.replace(/\W+/g, '-')}`
const shot = async (page: Page, info: TestInfo, name: string) => {
  await page.waitForTimeout(600)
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
async function open(page: Page, ctx: Parameters<typeof signIn>[0], baseURL: string, info: TestInfo) {
  await signIn(ctx, baseURL, tokenFor(info))
  await mockBrowserApis(page)
  await page.goto(`/activities/${ACTIVITY_ID}`)
  await expect(page.getByTestId('playback-controls')).toBeVisible(SLOW)
}
const seconds = (text: string) => text.split(':').reduce((acc, n) => acc * 60 + Number(n), 0)
const elapsedIn = async (scope: Page | ReturnType<Page['getByRole']>) =>
  seconds((await scope.getByTestId('playback-elapsed').textContent())!)

async function expectControlsInViewport(page: Page, dialog: ReturnType<Page['getByRole']>) {
  const vp = page.viewportSize()!
  const c = (await dialog.getByTestId('playback-controls').boundingBox())!
  expect(c.y).toBeGreaterThan(0)
  expect(c.y + c.height).toBeLessThanOrEqual(vp.height)
  expect(c.x).toBeGreaterThanOrEqual(0)
  expect(c.x + c.width).toBeLessThanOrEqual(vp.width)
  // The fit button sits above the panel without overlapping it.
  const fit = (await dialog.getByRole('button', { name: 'Fit route to screen' }).boundingBox())!
  expect(fit.y + fit.height).toBeLessThanOrEqual(c.y + 1)
}

test.describe('activity map full screen (SVG fallback)', () => {
  test.beforeEach(async ({ page }) => {
    await disableWebGL(page)
  })

  test('opens, keeps the controls usable, closes with the button and with Escape', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await expect(page.getByTestId('svg-track-fallback')).toBeVisible(SLOW)
    await shot(page, info, 'activity-fullscreen-inline')
    const openBtn = page.getByRole('button', { name: 'View map full screen' })
    await openBtn.click()
    const dialog = page.getByRole('dialog', { name: 'Activity map' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Close full screen map' })).toBeFocused()
    await expect(dialog.getByTestId('playback-controls')).toBeVisible()
    await expect(page.getByTestId('svg-track-fallback')).toHaveCount(1)
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
    // The SVG rescales to the overlay.
    const vp = page.viewportSize()!
    const svg = (await dialog.getByTestId('svg-track-fallback').boundingBox())!
    expect(svg.width).toBeGreaterThanOrEqual(vp.width - 1)
    expect(svg.height).toBeGreaterThanOrEqual(vp.height - 1)
    await expectControlsInViewport(page, dialog)
    await expectNoHorizontalOverflow(page)
    await shot(page, info, 'activity-fullscreen-svg-fallback')
    // Close with the button.
    await dialog.getByRole('button', { name: 'Close full screen map' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(openBtn).toBeFocused()
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden')
    // Close with Escape.
    await openBtn.click()
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(openBtn).toBeFocused()
  })

  test('playback survives the toggle: no reset, the trail keeps going', async ({ page, context, baseURL }, info) => {
    // The trail is dropped for good once the median frame time passes 50 ms (frame budget in
    // playback-state.ts). A busy runner (2 workers + next dev) hits that after the full-screen open,
    // so the frames are driven by a paused fake clock: 16 ms each, the same on every machine.
    await page.clock.install()
    await open(page, context, baseURL!, info)
    await expect(page.getByTestId('svg-track-fallback')).toBeVisible(SLOW)
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
    await page.getByRole('button', { name: '60x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await page.clock.runFor(2000)
    await expect.poll(() => elapsedIn(page)).toBeGreaterThan(100)
    await page.getByRole('button', { name: 'View map full screen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Activity map' })
    await expect(dialog.getByRole('button', { name: 'Pause' })).toBeVisible()
    const atOpen = await elapsedIn(dialog)
    expect(atOpen).toBeGreaterThan(100)
    await expect(dialog.getByRole('button', { name: '60x' })).toHaveAttribute('aria-pressed', 'true')
    await page.clock.runFor(1000)
    await expect.poll(() => elapsedIn(dialog)).toBeGreaterThan(atOpen)
    await expect(dialog.getByTestId('svg-playback-trail')).toBeVisible()
    await shot(page, info, 'activity-fullscreen-playing')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    const atClose = await elapsedIn(page)
    expect(atClose).toBeGreaterThanOrEqual(atOpen)
    await expect(page.getByRole('button', { name: /Pause|Play/ }).first()).toBeVisible()
    await page.getByRole('button', { name: 'Pause' }).click()
  })

  test('the chart playhead keeps following after a toggle', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    await expect(page.getByTestId('svg-track-fallback')).toBeVisible(SLOW)
    await page.getByRole('button', { name: 'View map full screen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Activity map' })
    await dialog.getByTestId('playback-scrubber').fill('1500')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('chart-playhead-value').first()).toBeVisible()
    await page.getByTestId('playback-scrubber').fill('2400')
    await expect(page.getByTestId('chart-playhead-value').first()).toBeVisible()
  })

  test('is localized in French', async ({ browser, baseURL }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, baseURL, locale: 'fr-FR' })
    const page = await ctx.newPage()
    await disableWebGL(page)
    await open(page, ctx, baseURL!, info)
    await page.getByRole('button', { name: 'Afficher la carte en plein écran' }).click()
    const dialog = page.getByRole('dialog', { name: "Carte de l'activité" })
    await expect(dialog.getByRole('button', { name: 'Fermer la carte plein écran' })).toBeFocused()
    await expect(dialog.getByRole('button', { name: 'Ajuster le parcours à l’écran' })).toBeVisible()
    await dialog.getByTestId('playback-scrubber').fill('1500')
    await shot(page, info, 'activity-fullscreen-fr')
    await ctx.close()
  })

  test('short landscape: controls stay inside the viewport', async ({ page, context, baseURL }, info) => {
    await page.setViewportSize({ width: 740, height: 360 })
    await open(page, context, baseURL!, info)
    await page.getByRole('button', { name: 'View map full screen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Activity map' })
    await expect(dialog).toBeVisible()
    await expectControlsInViewport(page, dialog)
    const close = (await dialog.getByRole('button', { name: 'Close full screen map' }).boundingBox())!
    const panel = (await dialog.getByTestId('playback-controls').boundingBox())!
    expect(close.y + close.height).toBeLessThanOrEqual(panel.y)
    await dialog.getByTestId('playback-scrubber').fill('1500')
    await shot(page, info, 'activity-fullscreen-short-landscape')
  })
})

test.describe('activity map full screen (MapLibre)', () => {
  test('one map instance, playback and trail continue across the toggle', async ({ page, context, baseURL }, info) => {
    await open(page, context, baseURL!, info)
    test.skip(!(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))), 'no WebGL2 (run with PW_WEBGL=1)')
    await expect(page.locator('.maplibregl-canvas')).toBeVisible(SLOW)
    await page.locator('.maplibregl-canvas').evaluate((el) => el.setAttribute('data-e2e-same', '1'))
    await page.getByRole('button', { name: '60x' }).click()
    await page.getByRole('button', { name: 'Play' }).click()
    await expect.poll(() => elapsedIn(page)).toBeGreaterThan(5)
    await page.getByRole('button', { name: 'View map full screen' }).click()
    const dialog = page.getByRole('dialog', { name: 'Activity map' })
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('.maplibregl-canvas[data-e2e-same="1"]')).toHaveCount(1)
    await expect.poll(async () => (await dialog.locator('.maplibregl-canvas').boundingBox())!.height).toBeGreaterThanOrEqual(page.viewportSize()!.height - 1)
    const atOpen = await elapsedIn(dialog)
    await expect.poll(() => elapsedIn(dialog)).toBeGreaterThan(atOpen)
    await expectControlsInViewport(page, dialog)
    // The OSM attribution stays visible above the playback panel.
    const attrib = (await dialog.locator('.maplibregl-ctrl-attrib').boundingBox())!
    const panel = (await dialog.getByTestId('playback-controls').boundingBox())!
    expect(attrib.y + attrib.height).toBeLessThan(panel.y)
    await page.waitForTimeout(2500) // software WebGL needs a few frames to repaint after the resize
    await shot(page, info, 'activity-fullscreen-webgl-playing')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('.maplibregl-canvas[data-e2e-same="1"]')).toHaveCount(1)
    await page.getByRole('button', { name: 'Pause' }).click()
  })
})
