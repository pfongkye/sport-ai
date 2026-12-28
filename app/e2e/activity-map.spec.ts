import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// Activity map and route proposal map: MapLibre when WebGL2 works, shared SVG track fallback otherwise.
// `e2e-gps-` tokens make the stub serve a latlng stream (a loop in Bordeaux) on every activity.
// WebGL in headless Chromium needs SwiftShader: run with PW_WEBGL=1 (see playwright.config.ts).
// Set PR_SHOTS_DIR to write screenshots somewhere else (used for the PR images).
const ACTIVITY_ID = '00000000-0000-4000-8000-000000000101'
// The first request after `next dev` starts compiles the map chunk, which can exceed the 5s default.
const SLOW = { timeout: 30_000 }
const style = 'nextjs-portal { display: none !important }'
const tokenFor = (info: TestInfo, prefix = 'e2e-gps') => `${prefix}-${info.project.name}-${info.title.replace(/\W+/g, '-')}`
const shot = async (page: Page, info: TestInfo, name: string, target?: Locator) => {
  // Bring the map into view (it sits below the fold) and let the overlay fade-in settle.
  await target?.scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  await page.screenshot({
    path: process.env.PR_SHOTS_DIR
      ? `${process.env.PR_SHOTS_DIR}/${info.project.name}-${name}.png`
      : `e2e-screenshots/${info.project.name}/${name}.png`,
    style,
  })
}

/** Make every WebGL context request fail, as on a device without WebGL. */
const disableWebGL = (page: Page) =>
  page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
      return (original as (...a: unknown[]) => unknown).call(this, type, ...rest)
    } as typeof original
  })

/** hasWebGL() passes (first webgl2 request works) but MapLibre's own context request fails. */
const failMapInit = (page: Page) =>
  page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    let probed = false
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === 'webgl2') {
        if (!probed) {
          probed = true
          return {} as never
        }
        return null
      }
      return (original as (...a: unknown[]) => unknown).call(this, type, ...rest)
    } as typeof original
  })

const webgl2Works = (page: Page) =>
  page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))

async function setup(page: Page, ctx: Parameters<typeof signIn>[0], baseURL: string, info: TestInfo, prefix?: string) {
  await signIn(ctx, baseURL, tokenFor(info, prefix))
  await mockBrowserApis(page)
}

async function suggestRoute(page: Page, placeLabel: string, radio: string, button: string) {
  await page.goto('/routes')
  await page.waitForLoadState('networkidle')
  await page.getByRole('radio', { name: radio }).click()
  await page.getByPlaceholder(placeLabel).fill('Bordeaux')
  await page.getByRole('button', { name: button }).click()
}

test.describe('activity map', () => {
  test('renders the MapLibre canvas when WebGL2 works', async ({ page, context, baseURL }, info) => {
    await setup(page, context, baseURL!, info)
    await page.goto(`/activities/${ACTIVITY_ID}`)
    // Not 'networkidle': MapLibre's worker script request is reported twice by Playwright and the second
    // one never completes, so the network never goes idle once the map starts. Wait on the canvas instead.
    test.skip(!(await webgl2Works(page)), 'headless Chromium has no WebGL2 (run with PW_WEBGL=1)')
    await expect(page.locator('.maplibregl-canvas')).toBeVisible(SLOW)
    await expect(page.getByTestId('svg-track-fallback')).toHaveCount(0)
    await expect(page.getByRole('img', { name: 'Map of the activity track' })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.waitForTimeout(500)
    await shot(page, info, 'activity-map-webgl', page.locator('.maplibregl-canvas'))
  })

  test('shows the SVG fallback and keeps the page working without WebGL', async ({ page, context, baseURL }, info) => {
    await setup(page, context, baseURL!, info)
    await disableWebGL(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`/activities/${ACTIVITY_ID}`)
    const fallback = page.getByTestId('svg-track-fallback')
    await expect(fallback).toBeVisible(SLOW)
    await expect(fallback.getByTestId('svg-track-line')).toBeVisible()
    await expect(fallback.getByTestId('svg-track-start')).toBeVisible()
    await expect(fallback.getByTestId('svg-track-end')).toBeVisible()
    await expect(fallback.getByText('Basemap unavailable')).toBeVisible()
    await expect(page.locator('.maplibregl-canvas')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByText('Distance').first()).toBeVisible()
    expect((await fallback.boundingBox())!.height).toBeCloseTo(320, 0)
    await expectNoHorizontalOverflow(page)
    expect(errors).toEqual([])
    await shot(page, info, 'activity-map-svg-fallback', fallback)
  })

  test('falls back to SVG when MapLibre init throws', async ({ page, context, baseURL }, info) => {
    await setup(page, context, baseURL!, info)
    await failMapInit(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`/activities/${ACTIVITY_ID}`)
    await expect(page.getByTestId('svg-track-fallback')).toBeVisible(SLOW)
    await expect(page.getByText('Basemap unavailable')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('SVG fallback is localized in French', async ({ browser, baseURL }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, baseURL, locale: 'fr-FR' })
    const page = await ctx.newPage()
    await setup(page, ctx, baseURL!, info)
    await disableWebGL(page)
    await page.goto(`/activities/${ACTIVITY_ID}`)
    await expect(page.getByTestId('svg-track-fallback').getByText('Fond de carte indisponible')).toBeVisible(SLOW)
    await expect(page.getByRole('img', { name: "Carte du tracé de l'activité" })).toBeVisible()
    await shot(page, info, 'activity-map-svg-fallback-fr', page.getByTestId('svg-track-fallback'))
    await ctx.close()
  })

  test('activity without GPS has no map section', async ({ page, context, baseURL }, info) => {
    await setup(page, context, baseURL!, info, 'e2e-nogps')
    await page.goto(`/activities/${ACTIVITY_ID}`)
    await page.waitForLoadState('networkidle')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByTestId('svg-track-fallback')).toHaveCount(0)
    await expect(page.locator('.maplibregl-canvas')).toHaveCount(0)
    await shot(page, info, 'activity-no-gps')
  })
})

test.describe('route proposal map', () => {
  test('renders the MapLibre canvas when WebGL2 works', async ({ page, context, baseURL }, info) => {
    await setup(page, context, baseURL!, info, 'e2e-route')
    await suggestRoute(page, 'e.g. Hyde Park, London', 'A place', 'Suggest a route')
    await expect(page.getByText('Ascent (est.)')).toBeVisible()
    test.skip(!(await webgl2Works(page)), 'headless Chromium has no WebGL2 (run with PW_WEBGL=1)')
    await expect(page.locator('.maplibregl-canvas')).toBeVisible()
    await expect(page.getByTestId('svg-track-fallback')).toHaveCount(0)
    await page.waitForTimeout(500)
    await shot(page, info, 'route-map-webgl', page.locator('.maplibregl-canvas'))
  })

  test('shows the SVG fallback without WebGL and keeps the summary', async ({ page, context, baseURL }, info) => {
    await setup(page, context, baseURL!, info, 'e2e-route')
    await disableWebGL(page)
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await suggestRoute(page, 'e.g. Hyde Park, London', 'A place', 'Suggest a route')
    const fallback = page.getByTestId('svg-track-fallback')
    await expect(fallback).toBeVisible(SLOW)
    await expect(fallback.getByTestId('svg-track-start')).toBeVisible()
    await expect(fallback.getByTestId('svg-track-end')).toBeVisible()
    await expect(fallback.getByText('Basemap unavailable')).toBeVisible()
    await expect(page.getByText('Ascent (est.)')).toBeVisible()
    await page.getByRole('button', { name: 'View map full screen' }).click()
    await expect(page.getByRole('dialog', { name: 'Route map' }).getByTestId('svg-track-fallback')).toBeVisible()
    await shot(page, info, 'route-map-svg-fallback-fullscreen')
    await page.getByRole('button', { name: 'Close full screen map' }).click()
    await expectNoHorizontalOverflow(page)
    await shot(page, info, 'route-map-svg-fallback', fallback)
    expect(errors).toEqual([])
  })

  test('SVG fallback is localized in French', async ({ browser, baseURL }, info) => {
    const ctx = await browser.newContext({ ...info.project.use, baseURL, locale: 'fr-FR' })
    const page = await ctx.newPage()
    await setup(page, ctx, baseURL!, info, 'e2e-route')
    await disableWebGL(page)
    await suggestRoute(page, 'ex. : Jardin du Luxembourg, Paris', 'Un lieu', 'Proposer un parcours')
    await expect(page.getByTestId('svg-track-fallback').getByText('Fond de carte indisponible')).toBeVisible()
    await ctx.close()
  })
})
