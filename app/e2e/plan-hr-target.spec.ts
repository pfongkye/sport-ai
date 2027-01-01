import { test, expect } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'

// The bpm range of a session zone is computed when the plan page renders, from the current max HR
// (here Tanaka for a 40 year old: 208 - 0.7 x 40 = 180, zone 2 = 60-70% = 108-126 bpm). It is not
// part of the stored session text.
test('a session with a zone shows its bpm range from the current max HR', async ({ context, page, baseURL }, testInfo) => {
  await signIn(context, baseURL!, `e2e-plan-hr-${testInfo.project.name}`)
  await mockBrowserApis(page)
  await page.goto('/plan')
  const card = page.getByRole('article', { name: /Easy run/i }).first()
  await expect(card).toContainText('Target HR 108-126 bpm (zone 2, from max HR 180).')
  await expect(card).toContainText('Steady aerobic run.')
  if (testInfo.project.name === 'desktop-1280x800') {
    await card.screenshot({ path: '../docs/pr-screenshots/scrub-max-hr/desktop-after.png' })
  }
})
