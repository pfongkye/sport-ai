import { test, expect } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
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
  await expect(page.getByRole('list', { name: "Today's picks vs daily target" }).getByRole('listitem')).toHaveCount(4)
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
