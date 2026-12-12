import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectBottomNavPinned, expectNoHorizontalOverflow } from './support/layout'
import { makeT } from '../src/lib/i18n/translate'
import { buildRunSeries } from '../src/lib/ai/analyst/series'
import { detectIntervals } from '../src/lib/ai/analyst/intervals'
import { bestNonOverlapping } from '../src/lib/ai/analyst/segments'
import { bestSegmentsTable, intervalsTable, lapsTable, type FormatCtx } from '../src/lib/ai/analyst/tables'
import { encodeTableBlock } from '../src/lib/ai/analyst/table-block'
import { twoByFourByHundred } from '../src/lib/ai/analyst/__fixtures__/synthetic-run'

/**
 * The analyst chat with the model mocked: the tables are built by the real table builders from a
 * synthetic 2 x 4 x 100 m session, exactly as the server writes them into the reply stream.
 */

const RUN = { date: '2026-10-06', distanceM: 645 }

function replies(locale: 'en' | 'fr') {
  const ctx: FormatCtx = { t: makeT(locale), locale, units: 'metric' }
  const r = twoByFourByHundred()
  const series = buildRunSeries({ latlng: r.latlng, heartrate: r.heartrate, altitude: r.altitude })!
  const detection = detectIntervals(series, 100)
  if (!detection.detected) throw new Error('fixture must contain intervals')
  const intervals = intervalsTable(detection, 100, RUN, ctx, ctx.t('analyst.note.gps'))
  const best = bestNonOverlapping(series, 100, 4)
  const bestTable = bestSegmentsTable(100, 4, best.segments, RUN, ctx, ctx.t('analyst.note.gps'))
  const laps = lapsTable(
    [
      { lapIndex: 1, startTimeS: 0, durationS: 300, distanceM: 1000, avgPaceSPerKm: 300, avgHrBpm: 148, maxHrBpm: 158, avgCadenceRpm: 168, elevationGainM: 6 },
      { lapIndex: 2, startTimeS: 300, durationS: 292, distanceM: 1000, avgPaceSPerKm: 292, avgHrBpm: 153, maxHrBpm: 161, avgCadenceRpm: 170, elevationGainM: 4 },
      { lapIndex: 3, startTimeS: 592, durationS: 287, distanceM: 1000, avgPaceSPerKm: 287, avgHrBpm: 157, maxHrBpm: 166, avgCadenceRpm: 171, elevationGainM: 9 },
    ],
    RUN,
    ctx
  )
  return {
    intervals:
      (locale === 'fr'
        ? 'Deux séries de 4 × 100 m détectées. La première répétition est la plus rapide.'
        : 'Two sets of 4 × 100 m found. The first rep of each set is the fastest.') + encodeTableBlock(intervals),
    best: (locale === 'fr' ? 'Les 4 meilleurs 100 m.' : 'The 4 fastest 100 m, none overlapping.') + encodeTableBlock(bestTable),
    laps: (locale === 'fr' ? 'Tours enregistrés par la montre.' : 'Laps recorded by the watch.') + encodeTableBlock(laps),
  }
}

/** Scroll only the message list so the table is at the top; scrolling the window would hide the page header. */
async function showTable(table: Locator) {
  await table.evaluate((el) => {
    window.scrollTo(0, 0)
    const list = el.closest('.overflow-y-auto') as HTMLElement
    list.scrollTop += el.getBoundingClientRect().top - list.getBoundingClientRect().top - 8
  })
}

async function shot(page: Page, project: string, name: string) {
  await page.screenshot({ path: `e2e-screenshots/${project}/analyst-${name}.png`, style: 'nextjs-portal { display: none !important }' })
}

/** The bottom nav is only asserted in English: its accessible name is translated. */
async function guards(page: Page, project: string, opts: { checkNav?: boolean } = {}) {
  await expectNoHorizontalOverflow(page)
  if (project.startsWith('mobile') && opts.checkNav !== false) await expectBottomNavPinned(page)
}

test.beforeEach(async ({ context, page, baseURL }) => {
  await signIn(context, baseURL!)
  await mockBrowserApis(page)
})

async function openAnalyst(page: Page) {
  await page.goto('/coach')
  await page.getByRole('radio', { name: /^(Analyst|Analyste)$/ }).click()
}

test('analyst shows its own empty state and sends agent=analyst', async ({ page }, testInfo) => {
  const project = testInfo.project.name
  const bodies: { agent?: string }[] = []
  await page.route('**/api/ai/chat', (r: Route) => {
    bodies.push(r.request().postDataJSON())
    return r.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' })
  })
  await page.route('**/api/ai/chat/history*', (r) => r.fulfill({ json: { messages: [], sessionId: 's1' } }))
  await openAnalyst(page)
  await expect(page.getByText('Ask your run analyst')).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Analyst' })).toHaveAttribute('aria-checked', 'true')
  await guards(page, project)
  await shot(page, project, 'empty')

  await page.getByRole('button', { name: 'Show the splits of my last run' }).click()
  await expect.poll(() => bodies.length).toBe(1)
  expect(bodies[0].agent).toBe('analyst')

  // The choice survives a reload; the coach is the default for a fresh browser.
  await page.reload()
  await expect(page.getByRole('radio', { name: 'Analyst' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('radio', { name: 'Coach' }).click()
  await page.getByPlaceholder('Ask your coach, or tap the mic…').fill('hello')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect.poll(() => bodies.length).toBe(2)
  expect(bodies[1].agent).toBe('coach')
})

test('interval session renders as a table with sets, reps and rests', async ({ page }, testInfo) => {
  const project = testInfo.project.name
  const text = replies('en')
  await page.route('**/api/ai/chat', (r) => r.fulfill({ status: 200, contentType: 'text/plain', body: text.intervals }))
  await page.route('**/api/ai/chat/history*', (r) => r.fulfill({ json: { messages: [], sessionId: 's1' } }))
  await openAnalyst(page)
  await page.getByPlaceholder('Ask about a run, e.g. my fastest 4 × 100 m…').fill('Break down my 2x4x100m')
  await page.getByRole('button', { name: 'Send' }).click()

  const table = page.getByTestId('analyst-table')
  await expect(table).toBeVisible()
  await expect(table.getByText('Interval session')).toBeVisible()
  await expect(table.getByText('Set 1')).toBeVisible()
  await expect(table.getByText('Set 2')).toBeVisible()
  await expect(table.getByRole('cell', { name: '1.1', exact: true })).toBeVisible()
  await expect(table.getByRole('cell', { name: '2.4', exact: true })).toBeVisible()
  expect(await table.getByRole('cell', { name: 'Rest', exact: true }).count()).toBe(7)
  await expect(table.getByText('exactly 100 m')).toBeVisible()
  // The raw fenced block never shows as text.
  await expect(page.getByText('sportai-table')).toHaveCount(0)
  await guards(page, project)
  await showTable(table)
  await shot(page, project, 'intervals')
})

test('best segments and recorded laps render in history after a reload', async ({ page }, testInfo) => {
  const project = testInfo.project.name
  const text = replies('en')
  await page.route('**/api/ai/chat/history*', (r) =>
    r.fulfill({
      json: {
        sessionId: 's1',
        messages: [
          { id: 'h1', role: 'user', content: 'My 4 fastest 100 m?', created_at: '2026-10-06T10:00:00Z' },
          { id: 'h2', role: 'assistant', content: text.best, created_at: '2026-10-06T10:00:05Z' },
          { id: 'h3', role: 'user', content: 'And the splits?', created_at: '2026-10-06T10:01:00Z' },
          { id: 'h4', role: 'assistant', content: text.laps, created_at: '2026-10-06T10:01:05Z' },
        ],
      },
    })
  )
  await page.goto('/coach')
  const tables = page.getByTestId('analyst-table')
  await expect(tables).toHaveCount(2)
  await expect(tables.nth(0).getByText('Fastest 4 × 100 m, no overlap')).toBeVisible()
  await expect(tables.nth(0).getByRole('cell', { name: 'Average' })).toBeVisible()
  await expect(tables.nth(1).getByText('Recorded laps')).toBeVisible()
  await expect(tables.nth(1).getByText('5:00 /km')).toBeVisible()
  await guards(page, project)
  await showTable(tables.nth(0))
  await shot(page, project, 'best-and-laps')
})

test('French labels and decimal commas', async ({ page, context, baseURL }, testInfo) => {
  const project = testInfo.project.name
  await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
  const text = replies('fr')
  await page.route('**/api/ai/chat/history*', (r) =>
    r.fulfill({
      json: {
        sessionId: 's1',
        messages: [
          { id: 'h1', role: 'user', content: 'Détaille mon fractionné', created_at: '2026-10-06T10:00:00Z' },
          { id: 'h2', role: 'assistant', content: text.intervals, created_at: '2026-10-06T10:00:05Z' },
        ],
      },
    })
  )
  await page.goto('/coach')
  const table = page.getByTestId('analyst-table')
  await expect(table.getByText('Séance de fractionné')).toBeVisible()
  await expect(table.getByText('Série 1')).toBeVisible()
  await expect(table.getByRole('cell', { name: 'Récup.' }).first()).toBeVisible()
  await expect(table.getByText(/\d,\d s/).first()).toBeVisible()
  await guards(page, project, { checkNav: false })
  await showTable(table)
  await shot(page, project, 'intervals-fr')
})

test('a malformed table block shows as code instead of breaking the message', async ({ page }) => {
  await page.route('**/api/ai/chat/history*', (r) =>
    r.fulfill({
      json: {
        sessionId: 's1',
        messages: [
          { id: 'h1', role: 'user', content: 'x', created_at: '2026-10-06T10:00:00Z' },
          { id: 'h2', role: 'assistant', content: 'Before.\n\n```sportai-table\n{"version":9}\n```\n\nAfter.', created_at: '2026-10-06T10:00:05Z' },
        ],
      },
    })
  )
  await page.goto('/coach')
  await expect(page.getByText('Before.')).toBeVisible()
  await expect(page.getByText('After.')).toBeVisible()
  await expect(page.getByTestId('analyst-table')).toHaveCount(0)
  await expect(page.getByText('{"version":9}')).toBeVisible()
})
