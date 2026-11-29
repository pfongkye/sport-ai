import { test, expect, type Page, type TestInfo } from '@playwright/test'
import fs from 'node:fs'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// Fixed header/bottom nav are hidden so they do not overlap the ring cards in the full-page capture.
const style = 'nextjs-portal { display: none !important } header, nav { visibility: hidden !important }'
const token = (testInfo: TestInfo) => `e2e-plan-ring-${testInfo.project.name}`
const OUT = process.env.RING_SHOTS_DIR

async function shots(page: Page, testInfo: TestInfo, name: string) {
  await expectNoHorizontalOverflow(page)
  const path = `e2e-screenshots/${testInfo.project.name}/${name}.png`
  await page.screenshot({ path, fullPage: true, style })
  if (OUT) {
    fs.mkdirSync(OUT, { recursive: true })
    fs.copyFileSync(path, `${OUT}/${testInfo.project.name}-${name}.png`)
  }
}

for (const locale of ['en', 'fr'] as const) {
  test(`completed sessions show a completion ring (${locale})`, async ({ browser, baseURL }, testInfo) => {
    const context = await browser.newContext({ ...testInfo.project.use, baseURL, locale: locale === 'en' ? 'en-US' : 'fr-FR' })
    const page = await context.newPage()
    await signIn(context, baseURL!, token(testInfo))
    await mockBrowserApis(page)
    await page.goto('/plan')
    const ring = (pct: number) => page.getByTestId('completion-ring').and(page.locator(`[data-percent="${pct}"]`))
    const arcOffset = async (pct: number) =>
      Number(await ring(pct).getByTestId('completion-ring-arc').getAttribute('stroke-dashoffset'))
    const circumference = 2 * Math.PI * 20

    await expect(ring(70)).toHaveCount(1)
    await expect(ring(70)).toContainText('70%')
    expect(await arcOffset(70)).toBeCloseTo(circumference * 0.3, 1)
    await expect(ring(100)).toHaveCount(1)
    expect(await arcOffset(100)).toBeCloseTo(0, 1)
    await expect(ring(110)).toHaveCount(1)
    expect(await arcOffset(110)).toBeCloseTo(0, 1)
    await expect(ring(116)).toHaveCount(1)
    // Fallback: the completed session with nothing to compare keeps its text badge.
    const done = locale === 'en' ? 'Done' : 'Faite'
    await expect(page.getByRole('article').getByText(done, { exact: true })).toHaveCount(1)

    await ring(70).scrollIntoViewIfNeeded()
    await shots(page, testInfo, `plan-completion-ring-${locale}`)
    await context.close()
  })
}
