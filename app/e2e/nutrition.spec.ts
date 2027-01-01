import { test, expect } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis, RECIPE_IMAGE_PNG } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'

// `e2e-nutrition-` tokens have a long run planned today, which uses all four fueling slots.
test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
  await signIn(context, baseURL!, `e2e-nutrition-${testInfo.project.name}`)
  await mockBrowserApis(page)
})

const style = 'nextjs-portal { display: none !important }'
const shotDir = (name: string) => `e2e-screenshots/${name}`

test('today view: hero, fuel timeline, rings and one card per slot', async ({ page }, testInfo) => {
  await page.goto('/nutrition')
  await expect(page.getByRole('heading', { name: 'Nutrition', level: 1 })).toBeVisible()
  await expect(page.getByTestId('day-type-chip')).toHaveText('Long day')
  await expect(page.getByTestId('fuel-timeline').getByRole('listitem')).toHaveCount(4)
  // No weight on this token: the daily ranges are per kg and a prompt asks for the weight.
  const targets = page.getByTestId('nutrition-targets')
  await expect(targets.getByTestId('target-carbs')).toContainText('Suggested: 6–10 g/kg a day')
  await expect(targets.getByTestId('target-protein')).toContainText('Suggested: 1.2–2 g/kg a day')
  await expect(targets.getByTestId('target-fat')).toContainText('Typical range: 20–35 % of energy')
  await expect(targets.getByTestId('no-weight-prompt')).toBeVisible()
  for (const slot of ['pre', 'during', 'post', 'main']) {
    await expect(page.getByTestId(`slot-${slot}`)).toBeVisible()
  }
  await expect(page.getByTestId('slot-main').getByTestId('why-line')).toContainText('Why this')
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-today.png`, style })
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-today-full.png`, fullPage: true, style })
})

test('like toggles optimistically and rolls back when the request fails', async ({ page }) => {
  await page.goto('/nutrition')
  const title = 'Lemon salmon with quinoa'
  const like = page.getByRole('button', { name: `Like ${title}` })
  await expect(like).toHaveAttribute('aria-pressed', 'false')

  // A failing request puts the heart back and shows the error.
  await page.route('**/api/nutrition/like', (r) => r.fulfill({ status: 500, json: { error: 'boom' } }))
  await like.click()
  await expect(page.getByText('Could not save your like')).toBeVisible()
  await expect(page.getByRole('button', { name: `Like ${title}` })).toHaveAttribute('aria-pressed', 'false')
  await page.unroute('**/api/nutrition/like')

  // The request is held until we release it: the heart must already be filled.
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  await page.route('**/api/nutrition/like', async (route) => {
    await gate
    await route.fulfill({ json: { recipeId: 'x', liked: true } })
  })
  await page.getByRole('button', { name: `Like ${title}` }).click()
  await expect(page.getByRole('button', { name: `Remove like from ${title}` })).toHaveAttribute('aria-pressed', 'true')
  release()
  await expect(page.getByRole('button', { name: `Remove like from ${title}` })).toHaveAttribute('aria-pressed', 'true')
})

test('favorites tab lists liked recipes', async ({ page }, testInfo) => {
  await page.goto('/nutrition')
  await page.getByRole('tab', { name: 'Favorites' }).click()
  const list = page.getByTestId('favorites-list')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list).toContainText('Chocolate milk recovery shake')
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-favorites.png`, style })

  // Unliking removes it from the tab.
  await page.getByRole('button', { name: 'Remove like from Chocolate milk recovery shake' }).click()
  await expect(page.getByText('No favorites yet')).toBeVisible()
})

test('recipe detail sheet shows ingredients, steps and macros', async ({ page }, testInfo) => {
  await page.goto('/nutrition')
  await page.getByRole('button', { name: 'Open recipe: Lemon salmon with quinoa' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('heading', { name: 'Lemon salmon with quinoa' })).toBeVisible()
  await expect(sheet.getByText('salmon fillet')).toBeVisible()
  await expect(sheet.getByText('Roast the salmon for 12 minutes.')).toBeVisible()
  await expect(sheet.getByText('640 kcal')).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-detail.png`, style })
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeHidden()
})

test('rest day (no session planned) shows the main meal only', async ({ page, context, baseURL }, testInfo) => {
  await signIn(context, baseURL!, `e2e-access-token-${testInfo.project.name}`)
  await page.goto('/nutrition')
  await expect(page.getByTestId('day-type-chip')).toHaveText('Rest day')
  await expect(page.getByTestId('meal-carousel').getByRole('listitem')).toHaveCount(1)
  await expectNoHorizontalOverflow(page)
})

test('recipe art shows the placeholder first, then swaps in the generated image', async ({ page }, testInfo) => {
  let polls = 0
  await page.route(/\/api\/nutrition\/image\?ids=/, async (route) => {
    polls++
    const ids = new URL(route.request().url()).searchParams.get('ids')!.split(',')
    // Not ready on the first poll, ready on the second.
    await route.fulfill({ json: { ready: polls >= 2 ? ids : [] } })
  })
  await page.route(/\/api\/nutrition\/image\/[0-9a-f-]+$/, (r) =>
    r.fulfill({ status: 200, contentType: 'image/png', body: RECIPE_IMAGE_PNG })
  )
  await page.goto('/nutrition')
  const art = page.getByTestId('slot-main').getByTestId('recipe-art')
  await expect(art).toHaveAttribute('data-image', 'placeholder')
  await expect(page.getByTestId('slot-main').locator('img')).toHaveCount(0)
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-image-placeholder.png`, style })

  await expect(art).toHaveAttribute('data-image', 'loaded', { timeout: 20_000 })
  await expect(page.getByTestId('slot-main').locator('img')).toHaveAttribute('src', /\/api\/nutrition\/image\//)
  expect(polls).toBeGreaterThanOrEqual(2)
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-image-swapped.png`, style })

  // The detail sheet shows the same image.
  await page.getByRole('button', { name: 'Open recipe: Lemon salmon with quinoa' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByTestId('recipe-art')).toHaveAttribute('data-image', 'loaded')
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-image-detail.png`, style })
})

test('skip writes the skipped state and hides the recipe; a failed skip restores it', async ({ page }, testInfo) => {
  const title = 'Lemon salmon with quinoa'
  await page.goto('/nutrition')
  await page.waitForLoadState('networkidle')

  // A failing request keeps the recipe and shows the error.
  await page.route('**/api/nutrition/skip', (r) => r.fulfill({ status: 500, json: { error: 'boom' } }))
  await page.getByRole('button', { name: `Skip ${title}` }).click()
  await expect(page.getByText('Could not skip this recipe')).toBeVisible()
  await expect(page.getByRole('button', { name: `Open recipe: ${title}` })).toBeVisible()
  await page.unroute('**/api/nutrition/skip')

  let body: Record<string, unknown> | null = null
  await page.route('**/api/nutrition/skip', async (route) => {
    body = route.request().postDataJSON()
    await route.fulfill({ json: { ...body, skipped: true } })
  })
  await page.getByRole('button', { name: `Skip ${title}` }).click()
  await expect(page.getByTestId('slot-main').getByTestId('skipped-note')).toBeVisible()
  await expect(page.getByRole('button', { name: `Open recipe: ${title}` })).toHaveCount(0)
  expect(body).toMatchObject({ slot: 'main', recipeId: expect.stringMatching(/^5eed0000-/) })
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-skipped.png`, style })
})

test('the why line is translated to French', async ({ browser, baseURL }, testInfo) => {
  const ctx = await browser.newContext({ ...testInfo.project.use, baseURL, locale: 'fr-FR' })
  const page = await ctx.newPage()
  await signIn(ctx, baseURL!, `e2e-nutrition-fr-${testInfo.project.name}`)
  await mockBrowserApis(page)
  await page.goto('/nutrition')
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
  const why = page.getByTestId('slot-main').getByTestId('why-line')
  await expect(why).toContainText('Pourquoi')
  await expect(why).toContainText('Un repas équilibré pour la journée, jour de sortie longue')
  await expect(why).not.toContainText('a balanced meal')
  await expect(page.getByRole('button', { name: /^Passer / }).first()).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-today-fr.png`, style })
  await ctx.close()
})

test('settings: dietary preferences are saved through the API', async ({ page }, testInfo) => {
  let body: Record<string, unknown> | null = null
  await page.route('**/api/nutrition/preferences', async (route) => {
    body = route.request().postDataJSON()
    await route.fulfill({ json: { preferences: body } })
  })
  await page.goto('/settings')
  await expect(page.getByLabel('Dislikes')).toBeVisible()
  await page.getByLabel('Diet').selectOption('vegetarian')
  await page.locator('label', { hasText: 'Peanut' }).click()
  await page.getByLabel('Dislikes').fill('olives')
  await page.getByLabel('Dislikes').press('Enter')
  await page.getByLabel('Favorite cuisines').fill('thai')
  await page.getByLabel('Favorite cuisines').press('Enter')
  await expectNoHorizontalOverflow(page)
  await page.getByRole('button', { name: 'Save preferences' }).click()
  await expect(page.getByText('Preferences saved.')).toBeVisible()
  // Stored preferences (mushrooms, italian) are pre-filled and kept; the new entries are appended.
  expect(body).toEqual({
    diet: 'vegetarian',
    allergies: ['peanut'],
    dislikes: ['mushrooms', 'olives'],
    cuisines: ['italian', 'thai'],
  })
  await page.getByRole('button', { name: 'Save preferences' }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: `${shotDir(testInfo.project.name)}/nutrition-preferences.png`, style })
})
