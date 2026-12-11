import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectNoHorizontalOverflow } from './support/layout'
import { RECIPES, RECIPE_TRANSLATIONS } from './support/fixtures.mjs'

// `e2e-nutrition-` tokens have a long run planned today (four slots). `-pending-` tokens have no French
// text for the main-meal recipe yet. The language comes from the `lang` cookie (no saved setting in the stub).
async function open(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  project: string,
  lang: 'en' | 'fr',
  mode: 'full' | 'pending' = 'full'
) {
  await signIn(
    context,
    baseURL,
    `e2e-nutrition-${mode === 'pending' ? 'pending-' : ''}i18n-${project}-${lang}`
  )
  await context.addCookies([{ name: 'lang', value: lang, url: baseURL }])
  await mockBrowserApis(page)
}

const style = 'nextjs-portal { display: none !important }'
const shotDir = (name: string) => `e2e-screenshots/${name}`

// English fixture strings (titles, ingredient names, steps) and French ones, plus UI tell-tale words.
const EN_TEXT = RECIPES.flatMap((r) => [
  r.title,
  r.description,
  ...r.ingredients.map((i: { name: string }) => i.name),
  ...r.steps,
]).filter((x): x is string => !!x)
const FR_TEXT = RECIPE_TRANSLATIONS.flatMap((r) => [
  r.title,
  r.description,
  ...r.ingredients.map((i: { name: string }) => i.name),
  ...r.steps,
]).filter((x): x is string => !!x)
const EN_WORDS = [
  'Why this',
  'Skip',
  'Protein',
  'Carbs',
  'Translating',
  'Ingredients',
  'Steps',
  'Favorites',
  'tbsp',
]
const FR_WORDS = [
  'Pourquoi',
  'Passer',
  'Protéines',
  'Glucides',
  'Traduction',
  'Ingrédients',
  'Étapes',
  'Favoris',
  'c. à s.',
]

/** Fails when `text` contains any string that belongs to the other language. */
function expectOnly(text: string, lang: 'en' | 'fr') {
  const other = lang === 'fr' ? [...EN_TEXT, ...EN_WORDS] : [...FR_TEXT, ...FR_WORDS]
  const own = lang === 'fr' ? [...FR_TEXT, ...FR_WORDS] : [...EN_TEXT, ...EN_WORDS]
  // Words spelled the same in both languages (e.g. quinoa) cannot leak.
  for (const s of other.filter((o) => !own.includes(o))) {
    // Shared words (e.g. the 'Macros' header or "Nutrition") are not in these lists.
    expect(text, `"${s}" is not ${lang}`).not.toContain(s)
  }
}

for (const lang of ['en', 'fr'] as const) {
  test.describe(lang, () => {
    test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
      await open(page, context, baseURL!, testInfo.project.name, lang)
    })

    test('cards, detail sheet and favorites contain only that language', async ({
      page,
    }, testInfo) => {
      await page.goto('/nutrition')
      const own = lang === 'fr' ? FR_TEXT : EN_TEXT
      const carousel = page.getByTestId('meal-carousel')
      await expect(carousel.getByRole('listitem').first()).toBeVisible()
      await expect(carousel).toContainText(
        lang === 'fr' ? 'Saumon au citron et quinoa' : 'Lemon salmon with quinoa'
      )
      expectOnly(await carousel.innerText(), lang)
      expectOnly(await page.getByTestId('fuel-timeline').innerText(), lang)
      expect(own.length).toBeGreaterThan(0)
      // aria-labels interpolate the title
      await expect(
        page.getByRole('button', {
          name:
            lang === 'fr'
              ? 'Ouvrir la recette : Saumon au citron et quinoa'
              : 'Open recipe: Lemon salmon with quinoa',
        })
      ).toBeVisible()
      await expectNoHorizontalOverflow(page)
      await page.screenshot({
        path: `${shotDir(testInfo.project.name)}/nutrition-today-${lang}.png`,
        style,
      })

      // Detail sheet
      await page
        .getByRole('button', {
          name:
            lang === 'fr'
              ? 'Ouvrir la recette : Saumon au citron et quinoa'
              : 'Open recipe: Lemon salmon with quinoa',
        })
        .click()
      const sheet = page.getByRole('dialog')
      await expect(
        sheet.getByRole('heading', {
          name: lang === 'fr' ? 'Saumon au citron et quinoa' : 'Lemon salmon with quinoa',
        })
      ).toBeVisible()
      await expect(
        sheet.getByText(lang === 'fr' ? 'filet de saumon' : 'salmon fillet')
      ).toBeVisible()
      await expect(
        sheet.getByText(
          lang === 'fr' ? 'Faites rôtir le saumon 12 minutes.' : 'Roast the salmon for 12 minutes.'
        )
      ).toBeVisible()
      expectOnly(await sheet.innerText(), lang)
      await expectNoHorizontalOverflow(page)
      await page.screenshot({
        path: `${shotDir(testInfo.project.name)}/nutrition-detail-${lang}.png`,
        style,
      })
      await sheet.getByRole('button', { name: lang === 'fr' ? 'Fermer' : 'Close' }).click()

      // Favorites
      await page.getByRole('tab', { name: lang === 'fr' ? 'Favoris' : 'Favorites' }).click()
      const list = page.getByTestId('favorites-list')
      await expect(list).toContainText(
        lang === 'fr' ? 'Shake de récupération au lait chocolaté' : 'Chocolate milk recovery shake'
      )
      expectOnly(await list.innerText(), lang)
    })

    test('quantities and macro letters follow the language', async ({ page }) => {
      await page.goto('/nutrition')
      const pre = page.getByTestId('slot-pre')
      await expect(pre).toContainText(lang === 'fr' ? 'G 78g' : 'C 78g')
      await page.getByTestId('slot-pre').getByRole('button').first().click()
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByText(lang === 'fr' ? '1 c. à s.' : '1 tbsp')).toBeVisible()
    })

    test('settings preferences section is fully translated', async ({ page }, testInfo) => {
      await page.goto('/settings')
      const heading = page.getByRole('heading', {
        name: lang === 'fr' ? 'Préférences alimentaires' : 'Dietary preferences',
      })
      await heading.scrollIntoViewIfNeeded()
      await expect(heading).toBeVisible()
      const section = page
        .locator('#nutrition-diet')
        .locator('xpath=ancestor::div[contains(@class,"space-y-4")][1]')
      await expect(
        section.getByRole('button', {
          name: lang === 'fr' ? 'Enregistrer les préférences' : 'Save preferences',
        })
      ).toBeVisible()
      expectOnly(await section.innerText(), lang)
      if (lang === 'fr') {
        await page.screenshot({
          path: `${shotDir(testInfo.project.name)}/settings-preferences-fr.png`,
          style,
        })
      }
    })
  })
}

test.describe('pending translation', () => {
  test.beforeEach(async ({ context, page, baseURL }, testInfo) => {
    await open(page, context, baseURL!, testInfo.project.name, 'fr', 'pending')
  })

  test('shows base-language text with a note, then swaps to French when ready', async ({
    page,
  }, testInfo) => {
    const polled: string[] = []
    let ready = false
    await page.route(/\/api\/nutrition\/translations\?/, (r) => {
      const url = new URL(r.request().url())
      polled.push(url.search)
      const fr = RECIPE_TRANSLATIONS[3]
      return r.fulfill({
        json: {
          locale: 'fr',
          items: ready
            ? [
                {
                  id: fr.recipe_id,
                  ready: true,
                  title: fr.title,
                  description: fr.description,
                  ingredients: fr.ingredients,
                  steps: fr.steps,
                },
              ]
            : [{ id: fr.recipe_id, ready: false }],
        },
      })
    })

    await page.goto('/nutrition')
    const main = page.getByTestId('slot-main')
    await expect(main).toContainText('Lemon salmon with quinoa')
    await expect(main.getByTestId('translating')).toHaveText('Traduction…')
    // The other slots are already French
    await expect(page.getByTestId('slot-post')).toContainText(
      'Shake de récupération au lait chocolaté'
    )
    await expect(page.getByTestId('slot-post').getByTestId('translating')).toHaveCount(0)
    await expectNoHorizontalOverflow(page)
    await main.scrollIntoViewIfNeeded()
    await page.screenshot({
      path: `${shotDir(testInfo.project.name)}/nutrition-pending-fr.png`,
      style,
    })

    // Detail sheet shows the note too and stays readable in the base language
    await main.getByRole('button').first().click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByTestId('translating')).toBeVisible()
    await expect(sheet.getByText('Roast the salmon for 12 minutes.')).toBeVisible()

    ready = true
    await expect(sheet.getByText('Faites rôtir le saumon 12 minutes.')).toBeVisible({
      timeout: 15_000,
    })
    await expect(sheet.getByTestId('translating')).toHaveCount(0)
    await expect(sheet.getByRole('heading', { name: 'Saumon au citron et quinoa' })).toBeVisible()
    await sheet.getByRole('button', { name: 'Fermer' }).click()
    await expect(main).toContainText('Saumon au citron et quinoa')
    await expect(main.getByTestId('translating')).toHaveCount(0)
    expect(polled.length).toBeGreaterThan(0)
    expect(polled[0]).toContain(`ids=${RECIPES[3].id}`)
    expect(polled[0]).toContain('locale=fr')
  })
})
