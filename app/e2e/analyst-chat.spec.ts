import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { signIn } from './support/auth'
import { mockBrowserApis } from './support/mock-api'
import { expectBottomNavPinned, expectNoHorizontalOverflow } from './support/layout'
import { makeT } from '../src/lib/i18n/translate'
import { buildRunSeries } from '../src/lib/ai/analyst/series'
import { detectIntervals } from '../src/lib/ai/analyst/intervals'
import { bestNonOverlapping } from '../src/lib/ai/analyst/segments'
import { bestSegmentsTable, candidatesTable, intervalsTable, courseCompareTable, lapCompareTable, lapsTable, referenceCompareTable, segmentCompareTable, type FormatCtx } from '../src/lib/ai/analyst/tables'
import { encodeContextBlock, encodeTableBlock } from '../src/lib/ai/analyst/table-block'
import { selectLaps } from '../src/lib/ai/analyst/laps'
import { compareOnCourse } from '../src/lib/ai/analyst/course'
import { E, N, routeRun } from '../src/lib/ai/analyst/__fixtures__/route'
import { readStoredLaps } from '../src/lib/ai/analyst/load'
import { compareLaps, compareSegments, compareToReferenceLaps } from '../src/lib/ai/analyst/compare'
import { syntheticRun } from '../src/lib/ai/analyst/__fixtures__/synthetic-run'
import type { SegmentStats } from '../src/lib/ai/analyst/segments'
import { twoByFourByHundred } from '../src/lib/ai/analyst/__fixtures__/synthetic-run'

/**
 * Run analysis in the coach chat with the model mocked. The coach delegates to the analyst
 * sub-agent; the tables are built by the real table builders from a synthetic 2 x 4 x 100 m
 * session, exactly as the server writes them into the reply stream.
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
/** Comparisons open on the chart: switch the figure to its table (the exact numbers). */
async function openTable(figure: Locator, locale: 'en' | 'fr' = 'en') {
  await figure.getByRole('button', { name: locale === 'fr' ? 'Tableau' : 'Table', exact: true }).click()
}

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

// A chart that throws while rendering (recharts got a "ref" data key once) must fail the test, not hide behind a retry.
let pageErrors: string[] = []
test.beforeEach(async ({ page }) => {
  pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
})
test.afterEach(() => {
  expect(pageErrors, 'runtime errors in the page').toEqual([])
})

const COMPOSER = 'Ask your coach, or tap the mic…'

test('the coach chat has no agent switch and offers run analysis suggestions', async ({ page }, testInfo) => {
  const project = testInfo.project.name
  const bodies: Record<string, unknown>[] = []
  await page.route('**/api/ai/chat', (r: Route) => {
    bodies.push(r.request().postDataJSON())
    return r.fulfill({ status: 200, contentType: 'text/plain', body: 'ok' })
  })
  await page.route('**/api/ai/chat/history*', (r) => r.fulfill({ json: { messages: [], sessionId: 's1' } }))
  await page.goto('/coach')
  await expect(page.getByText('Ask your AI coach')).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
  await expect(page.getByText('Chat with')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'What were my 4 fastest 100 m, without overlap?' })).toBeVisible()
  await guards(page, project)
  await shot(page, project, 'empty')

  await page.getByRole('button', { name: 'Break down my last interval session, rests included' }).click()
  await expect.poll(() => bodies.length).toBe(1)
  expect(bodies[0]).not.toHaveProperty('agent')
})

test('interval session renders as a table with sets, reps and rests', async ({ page }, testInfo) => {
  const project = testInfo.project.name
  const text = replies('en')
  await page.route('**/api/ai/chat', (r) => r.fulfill({ status: 200, contentType: 'text/plain', body: text.intervals }))
  await page.route('**/api/ai/chat/history*', (r) => r.fulfill({ json: { messages: [], sessionId: 's1' } }))
  await page.goto('/coach')
  await page.getByPlaceholder(COMPOSER).fill('Break down my 2x4x100m')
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

function candidatesReply(locale: 'en' | 'fr') {
  const ctx: FormatCtx = { t: makeT(locale), locale, units: 'metric' }
  const runs = [
    { id: 'a', startedAt: '2026-12-08T08:00:00Z', localDate: '2026-12-08', localTime: '09:00', distanceM: 9500, durationS: 3135, name: 'Morning run' },
    { id: 'b', startedAt: '2026-11-24T08:00:00Z', localDate: '2026-11-24', localTime: '08:30', distanceM: 10500, durationS: 3390, name: null },
    { id: 'c', startedAt: '2026-11-10T07:00:00Z', localDate: '2026-11-10', localTime: '07:45', distanceM: 10080, durationS: 3250, name: '10K Lyon' },
  ]
  const table = candidatesTable(ctx.t('analyst.title.candidates'), runs, ctx, [ctx.t('analyst.note.choose')])
  return (locale === 'fr' ? 'Plusieurs sorties correspondent à 10 km. Laquelle voulez-vous ?' : 'Several runs are close to 10 km. Which one do you mean?') + encodeTableBlock(table)
}

for (const locale of ['en', 'fr'] as const) {
  test(`which-run list when several runs fit (${locale})`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    if (locale === 'fr') await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    await page.route('**/api/ai/chat/history*', (r) =>
      r.fulfill({
        json: {
          sessionId: 's1',
          messages: [
            { id: 'h1', role: 'user', content: locale === 'fr' ? 'Les tours de ma sortie de 10 km' : 'Splits of my 10 km run', created_at: '2026-12-10T10:00:00Z' },
            { id: 'h2', role: 'assistant', content: candidatesReply(locale), created_at: '2026-12-10T10:00:05Z' },
          ],
        },
      })
    )
    await page.goto('/coach')
    const table = page.getByTestId('analyst-table')
    await expect(table.getByText(locale === 'fr' ? 'Quelle sortie voulez-vous dire ?' : 'Which run do you mean?')).toBeVisible()
    const rows = table.locator('tbody tr')
    await expect(rows).toHaveCount(3)
    // latest first, numbered, with the start time so two runs on one day can be told apart
    await expect(rows.nth(0)).toContainText('2026-12-08 09:00')
    await expect(rows.nth(1)).toContainText('2026-11-24 08:30')
    await expect(rows.nth(2)).toContainText('10K Lyon')
    await expect(rows.nth(0)).toContainText(locale === 'fr' ? '9,50 km' : '9.50 km')
    await guards(page, project, { checkNav: locale === 'en' })
    await showTable(table)
    await shot(page, project, `which-run-${locale}`)
  })
}

function rankedLapsReply(locale: 'en' | 'fr', sortBy: 'lap' | 'pace' = 'lap') {
  const ctx: FormatCtx = { t: makeT(locale), locale, units: 'metric' }
  const lap = (i: number, durationS: number, distanceM = 1000) => ({
    lapIndex: i,
    startTimeS: (i - 1) * 330,
    durationS,
    distanceM,
    avgPaceSPerKm: Math.round((durationS / distanceM) * 1000),
    avgHrBpm: 150 + i,
    maxHrBpm: 158 + i,
  })
  const laps = [lap(1, 330), lap(2, 322), lap(3, 318), lap(4, 325), lap(5, 321), lap(6, 340), lap(7, 335), lap(8, 329), lap(9, 50, 200)]
  const sel = selectLaps(laps, 'fastest', 3, sortBy)
  const table = lapsTable(sel.shown, RUN, ctx, { order: 'fastest', excludedPartial: sel.excludedPartial, sortBy, ranks: sel.ranks })
  return (locale === 'fr' ? 'Le tour 3 est le plus rapide.' : 'Lap 3 is the fastest.') + encodeTableBlock(table)
}

for (const locale of ['en', 'fr'] as const) {
  test(`fastest recorded laps: rank and watch lap number are separate columns (${locale})`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    if (locale === 'fr') await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    await page.route('**/api/ai/chat/history*', (r) =>
      r.fulfill({
        json: {
          sessionId: 's1',
          messages: [
            { id: 'h1', role: 'user', content: locale === 'fr' ? 'Mes 3 tours les plus rapides' : 'My 3 fastest laps', created_at: '2026-12-10T10:00:00Z' },
            { id: 'h2', role: 'assistant', content: rankedLapsReply(locale), created_at: '2026-12-10T10:00:05Z' },
          ],
        },
      })
    )
    await page.goto('/coach')
    const table = page.getByTestId('analyst-table')
    await expect(table.getByText(locale === 'fr' ? 'Les 3 tours enregistrés les plus rapides' : 'Fastest 3 recorded laps')).toBeVisible()
    const rows = table.locator('tbody tr')
    await expect(rows).toHaveCount(3)
    // shown in lap order: lap 2 (rank 3), lap 3 (rank 1), lap 5 (rank 2); the partial lap 9 is not ranked
    const cell = (row: number, col: number) => rows.nth(row).locator('td').nth(col)
    await expect(table.getByRole('columnheader').nth(0)).toHaveText(locale === 'fr' ? 'Rang' : 'Rank')
    await expect(table.getByRole('columnheader').nth(1)).toHaveText(locale === 'fr' ? 'Tour' : 'Lap')
    await expect([await cell(0, 1).textContent(), await cell(1, 1).textContent(), await cell(2, 1).textContent()]).toEqual(['2', '3', '5'])
    await expect([await cell(0, 0).textContent(), await cell(1, 0).textContent(), await cell(2, 0).textContent()]).toEqual(['3', '1', '2'])
    // the best lap (rank 1) is the highlighted one, wherever it is
    await expect(rows.nth(1)).toHaveClass(/font-medium/)
    await expect(rows.nth(0)).not.toHaveClass(/font-medium/)
    await expect(table).toContainText(locale === 'fr' ? 'exclu du classement' : 'left out of the ranking')
    await guards(page, project, { checkNav: locale === 'en' })
    await showTable(table)
    await shot(page, project, `laps-fastest-${locale}`)
  })
}

test('fastest laps sorted by pace when the athlete asks for that order', async ({ page }, testInfo) => {
  const project = testInfo.project.name
  await page.route('**/api/ai/chat/history*', (r) =>
    r.fulfill({
      json: {
        sessionId: 's1',
        messages: [
          { id: 'h1', role: 'user', content: 'My 3 fastest laps, sorted from fastest to slowest', created_at: '2026-12-10T10:00:00Z' },
          { id: 'h2', role: 'assistant', content: rankedLapsReply('en', 'pace'), created_at: '2026-12-10T10:00:05Z' },
        ],
      },
    })
  )
  await page.goto('/coach')
  const rows = page.getByTestId('analyst-table').locator('tbody tr')
  await expect(rows).toHaveCount(3)
  await expect([await rows.nth(0).locator('td').nth(1).textContent(), await rows.nth(1).locator('td').nth(1).textContent(), await rows.nth(2).locator('td').nth(1).textContent()]).toEqual(['3', '5', '2'])
  await expect(rows.nth(0)).toHaveClass(/font-medium/)
  await expect(page.getByTestId('analyst-table')).toContainText('Sorted by pace')
  await guards(page, project)
  await showTable(page.getByTestId('analyst-table'))
  await shot(page, project, 'laps-fastest-by-pace')
})

function compareReplies(locale: 'en' | 'fr') {
  const ctx: FormatCtx = { t: makeT(locale), locale, units: 'metric' }
  const run = (id: string, date: string, time: string, distanceM: number) => ({ id, startedAt: `${date}T${time}:00Z`, localDate: date, localTime: time, distanceM, durationS: 3300, name: null })
  const seg = (durationS: number): SegmentStats => ({
    startM: 2400, endM: 3400, distanceM: 1000, startS: 754, endS: 754 + durationS, durationS, paceSPerKm: durationS,
    avgHrBpm: 168, maxHrBpm: 174, hrStartBpm: null, hrEndBpm: null, elevationDeltaM: null, avgCadence: null,
  })
  const a = run('a', '2026-12-08', '09:00', 10020)
  const b = run('b', '2026-11-24', '08:30', 10110)
  const c = run('c', '2026-11-10', '07:45', 10050)
  const d = run('d', '2026-10-27', '08:00', 700)
  const e = run('e', '2026-10-13', '08:00', 9900)
  const segs = compareSegments([
    { run: a, segment: seg(318.4), reason: null },
    { run: b, segment: seg(322.1), reason: null },
    { run: c, segment: seg(316.9), reason: null },
    { run: d, segment: null, reason: 'too_short' },
    { run: e, segment: null, reason: 'no_distance_data' },
  ])
  const lap = (i: number, s: number) => ({ lapIndex: i, startTimeS: i * 330, durationS: s, distanceM: 1000 })
  const withLaps = [
    { ...a, laps: [lap(1, 330), lap(2, 322), lap(3, 318), lap(4, 325), lap(5, 321)] },
    { ...b, laps: [lap(1, 335), lap(2, 328), lap(3, 326), lap(4, 330)] },
    { ...c, laps: [lap(1, 332), lap(2, 320), lap(3, 317), lap(4, 322), lap(5, 319)] },
  ]
  const laps = compareLaps(withLaps)
  if (!laps.comparable) throw new Error('fixture laps must be comparable')
  return {
    segment: (locale === 'fr' ? 'Votre meilleur km est du 10 novembre.' : 'Your best km is from 10 November.') + encodeTableBlock(segmentCompareTable(1000, segs, ctx, ctx.t('analyst.note.gps'))),
    laps: (locale === 'fr' ? 'Les tours sont comparables.' : 'The laps are comparable.') + encodeTableBlock(lapCompareTable(laps as never, withLaps, ctx)),
  }
}

for (const locale of ['en', 'fr'] as const) {
  test(`compare runs: fastest segment and lap by lap (${locale})`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    if (locale === 'fr') await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    const replies = compareReplies(locale)
    await page.route('**/api/ai/chat/history*', (r) =>
      r.fulfill({
        json: {
          sessionId: 's1',
          messages: [
            { id: 'h1', role: 'user', content: locale === 'fr' ? 'Compare le meilleur km de mes sorties' : 'Compare the best km of my runs', created_at: '2026-12-10T10:00:00Z' },
            { id: 'h2', role: 'assistant', content: replies.segment, created_at: '2026-12-10T10:00:05Z' },
            { id: 'h3', role: 'user', content: locale === 'fr' ? 'Et tour par tour ?' : 'And lap by lap?', created_at: '2026-12-10T10:01:00Z' },
            { id: 'h4', role: 'assistant', content: replies.laps, created_at: '2026-12-10T10:01:05Z' },
          ],
        },
      })
    )
    await page.goto('/coach')
    const tables = page.getByTestId('analyst-table')
    await expect(tables).toHaveCount(2)
    const seg = tables.nth(0)
    await openTable(seg, locale)
    await expect(seg.getByText(locale === 'fr' ? 'Les 1000 m les plus rapides de chaque sortie' : 'Fastest 1000 m in each run')).toBeVisible()
    await expect(seg.locator('tbody tr')).toHaveCount(3) // three measured runs
    // the fastest run (316.9 s) is the 3rd row (runs are in date order) and is the highlighted one
    await expect(seg.locator('tbody tr').nth(2)).toContainText(locale === 'fr' ? '5:16,9' : '5:16.9')
    // the two runs that could not be measured are named, not dropped
    await expect(seg).toContainText(locale === 'fr' ? 'non comparée' : 'not compared')
    await expect(seg.getByText(locale === 'fr' ? 'plus courte que 1000 m' : 'shorter than 1000 m', { exact: false })).toBeVisible()
    await expect(seg.getByText(locale === 'fr' ? 'pas de données GPS' : 'no GPS or pace data', { exact: false })).toBeVisible()
    const lapsTable = tables.nth(1)
    await openTable(lapsTable, locale)
    await expect(lapsTable.getByRole('columnheader')).toHaveCount(4)
    await expect(lapsTable.locator('tbody tr').last()).toContainText(locale === 'fr' ? 'Meilleur tour' : 'Best lap')
    await guards(page, project, { checkNav: locale === 'en' })
    await showTable(seg)
    await shot(page, project, `compare-segment-${locale}`)
    await showTable(lapsTable)
    await shot(page, project, `compare-laps-${locale}`)
  })
}

function referenceReply(locale: 'en' | 'fr') {
  const ctx: FormatCtx = { t: makeT(locale), locale, units: 'metric' }
  const run = (id: string, date: string, distanceM: number) => ({ id, startedAt: `${date}T11:00:00Z`, localDate: date, localTime: '12:00', distanceM, durationS: 3000, name: null })
  // today's run: an interval-style lap list (not 1 km laps); last Sunday: no recorded laps, measured on its track
  const laps = [
    { lapIndex: 1, startTimeS: 0, durationS: 300, distanceM: 1000, avgPaceSPerKm: 300 },
    { lapIndex: 2, startTimeS: 300, durationS: 82, distanceM: 400, avgPaceSPerKm: 205 },
    { lapIndex: 3, startTimeS: 382, durationS: 130, distanceM: 400, avgPaceSPerKm: 325 },
    { lapIndex: 4, startTimeS: 512, durationS: 80, distanceM: 400, avgPaceSPerKm: 200 },
    { lapIndex: 5, startTimeS: 592, durationS: 128, distanceM: 400, avgPaceSPerKm: 320 },
    { lapIndex: 6, startTimeS: 720, durationS: 1500, distanceM: 5000, avgPaceSPerKm: 300 },
  ]
  const r = syntheticRun([{ seconds: 1500, speed: 3.6 }])
  const series = buildRunSeries({ latlng: r.latlng })!
  const cmp = compareToReferenceLaps(run('today', '2026-12-13', 7600), laps, [{ run: run('sunday', '2026-12-06', 5400), series }])
  return (locale === 'fr' ? 'Les segments sont les tours enregistrés d’aujourd’hui.' : 'The segments are the laps recorded today.') + encodeTableBlock(referenceCompareTable(cmp, ctx))
}

for (const locale of ['en', 'fr'] as const) {
  test(`recorded laps of one run against the same segments of a run without laps (${locale})`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    if (locale === 'fr') await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    await page.route('**/api/ai/chat/history*', (r) =>
      r.fulfill({
        json: {
          sessionId: 's1',
          messages: [
            { id: 'h1', role: 'user', content: locale === 'fr' ? 'Compare les tours enregistrés d’aujourd’hui avec les mêmes segments de dimanche dernier' : 'Compare the recorded laps of today with the same segments from last Sunday', created_at: '2026-12-13T10:00:00Z' },
            { id: 'h2', role: 'assistant', content: referenceReply(locale), created_at: '2026-12-13T10:00:05Z' },
          ],
        },
      })
    )
    await page.goto('/coach')
    const table = page.getByTestId('analyst-table')
    await openTable(table, locale)
    await expect(table.getByText(locale === 'fr' ? 'Mêmes segments que les tours enregistrés du 2026-12-13' : 'Same segments as the recorded laps of 2026-12-13')).toBeVisible()
    // the segments are today's laps (1000, 400, 400, 400, 400 m...), not 1 km splits
    const rows = table.locator('tbody tr')
    await expect(rows).toHaveCount(7) // 6 laps + total
    await expect(rows.nth(1).locator('td').nth(1)).toHaveText(locale === 'fr' ? '1,00–1,40' : '1.00–1.40')
    await expect(table.getByRole('columnheader').nth(2)).toContainText(locale === 'fr' ? 'enregistré' : 'recorded')
    await expect(table.getByRole('columnheader').nth(3)).toContainText(locale === 'fr' ? 'mesuré' : 'measured')
    await expect(rows.nth(6)).toContainText(locale === 'fr' ? 'Total' : 'Total')
    await guards(page, project, { checkNav: locale === 'en' })
    await showTable(table)
    await shot(page, project, `compare-reference-laps-${locale}`)
  })
}

function filteredLapsReply(locale: 'en' | 'fr') {
  const ctx: FormatCtx = { t: makeT(locale), locale, units: 'metric' }
  // stored like the Strava import in the athlete's screenshot: numbered from 0, laps of different lengths
  const laps = readStoredLaps({ laps: [
    { lapIndex: 0, startTimeS: 0, durationS: 622, distanceM: 2160, avgHrBpm: 185, maxHrBpm: 192 },
    { lapIndex: 1, startTimeS: 622, durationS: 578, distanceM: 1720, avgHrBpm: 177, maxHrBpm: 190 },
    { lapIndex: 2, startTimeS: 1200, durationS: 668, distanceM: 2440, avgHrBpm: 173, maxHrBpm: 187 },
    { lapIndex: 3, startTimeS: 1868, durationS: 1567, distanceM: 4580, avgHrBpm: 157, maxHrBpm: 177 },
    { lapIndex: 4, startTimeS: 3435, durationS: 590, distanceM: 2060, avgHrBpm: 175, maxHrBpm: 186 },
    { lapIndex: 5, startTimeS: 4025, durationS: 633, distanceM: 1360, avgHrBpm: 150, maxHrBpm: 160 },
  ] })
  const sel = selectLaps(laps, 'fastest', 4, 'lap', { maxPaceSPerKm: 300 })
  const table = lapsTable(sel.shown, { date: '2026-12-13', distanceM: 14320 }, ctx, {
    order: 'fastest', excludedPartial: sel.excludedPartial, sortBy: 'lap', ranks: sel.ranks,
    filter: { maxPaceSPerKm: 300, minPaceSPerKm: null, outside: sel.outsideFilter, requested: 4 },
  })
  return (locale === 'fr' ? 'Trois tours sont à 5:00 /km ou plus vite.' : 'Three laps are at 5:00 /km or faster.') + encodeTableBlock(table)
}

for (const locale of ['en', 'fr'] as const) {
  test(`fastest recorded laps under 5 min/km: only matching laps, numbered from 1 (${locale})`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    if (locale === 'fr') await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    await page.route('**/api/ai/chat/history*', (r) =>
      r.fulfill({
        json: {
          sessionId: 's1',
          messages: [
            { id: 'h1', role: 'user', content: locale === 'fr' ? 'Utilise plutôt les tours enregistrés les plus rapides moins de 5 minutes/km de la sortie d’aujourd’hui' : 'Use the fastest recorded laps under 5 min/km of today’s run', created_at: '2026-12-13T17:00:00Z' },
            { id: 'h2', role: 'assistant', content: filteredLapsReply(locale), created_at: '2026-12-13T17:00:05Z' },
          ],
        },
      })
    )
    await page.goto('/coach')
    const table = page.getByTestId('analyst-table')
    await expect(table.getByText(locale === 'fr' ? '3 tours enregistrés à 5:00 /km ou plus vite' : '3 recorded laps at 5:00 /km or faster')).toBeVisible()
    const rows = table.locator('tbody tr')
    await expect(rows).toHaveCount(3)
    const lapCol = async (i: number) => (await rows.nth(i).locator('td').nth(1).textContent())?.trim()
    expect([await lapCol(0), await lapCol(1), await lapCol(2)]).toEqual(['1', '3', '5'])
    await expect(table).not.toContainText('5:36 /km')
    await expect(table).not.toContainText('5:42 /km')
    await expect(table).toContainText(locale === 'fr' ? 'moins que les 4 demandés' : 'fewer than the 4 asked')
    await guards(page, project, { checkNav: locale === 'en' })
    await showTable(table)
    await shot(page, project, `laps-under-5-${locale}`)
  })
}

function courseReply(locale: 'en' | 'fr') {
  const ctx: FormatCtx = { t: makeT(locale), locale, units: 'metric' }
  const run = (id: string, date: string, distanceM: number) => ({ id, startedAt: `${date}T11:00:00Z`, localDate: date, localTime: '12:00', distanceM, durationS: 3000, name: null })
  const l = (m: number, s: number) => ({ m, s })
  // today: laps of different lengths along an L-shaped route, the fast ones under 5:00 /km
  const plan = [l(2160, 622), l(1720, 578), l(2440, 668), l(1580, 540)]
  const legs = plan.map((p, i) => ({ ...(i % 2 ? N : E), m: p.m, speed: p.m / p.s }))
  let t = 0
  const laps = plan.map((p, i) => {
    const lap = { lapIndex: i + 1, startTimeS: t, durationS: p.s, distanceM: p.m }
    t += p.s
    return lap
  })
  const today = buildRunSeries({ latlng: routeRun(legs) })!
  // Sunday: starts 800 m earlier on another street, then runs the same road at other paces
  const sundayLegs = [{ ...N, m: 500, speed: 3 }, { ...E, m: 800, speed: 3 }, ...plan.map((p, i) => ({ ...(i % 2 ? N : E), m: p.m, speed: (p.m / p.s) * (i === 2 ? 0.95 : 1.03) }))]
  const sunday = buildRunSeries({ latlng: routeRun(sundayLegs, { x0: -800, y0: -500 }) })!
  const sel = [1, 3]
  const cmp = compareOnCourse({ run: run('today', '2026-12-13', 14320), series: today, laps }, [{ run: run('sun', '2026-12-07', 9200), series: sunday }], sel)
  const context = encodeContextBlock({ runs: [{ activityId: '550e8400-e29b-41d4-a716-4466554400d0', date: '2026-12-13' }], laps: [{ activityId: '550e8400-e29b-41d4-a716-4466554400d0', laps: sel }] })
  const table = courseCompareTable(cmp, ctx)
  // as the tool writes it when Sunday has no recorded laps (tools/analyst.ts withNotes)
  table.footnotes = [ctx.t('analyst.note.computedLaps', { run: '2026-12-07 · 9.20 km'.replace('.', locale === 'fr' ? ',' : '.'), ref: '2026-12-13 · 14.32 km'.replace('.', locale === 'fr' ? ',' : '.') }), ...(table.footnotes ?? [])]
  return (locale === 'fr' ? 'Sur les mêmes tronçons, le tour 3 était plus lent dimanche.' : 'On the same stretches, lap 3 was slower on Sunday.') + encodeTableBlock(table) + context
}

for (const locale of ['en', 'fr'] as const) {
  test(`selected laps compared on the same GPS stretches; the context note stays hidden (${locale})`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    if (locale === 'fr') await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    await page.route('**/api/ai/chat/history*', (r) =>
      r.fulfill({
        json: {
          sessionId: 's1',
          messages: [
            { id: 'h1', role: 'user', content: locale === 'fr' ? 'Compare ces tours avec les mêmes segments de dimanche' : 'Compare those laps with the same segments from Sunday', created_at: '2026-12-13T19:00:00Z' },
            { id: 'h2', role: 'assistant', content: courseReply(locale), created_at: '2026-12-13T19:00:05Z' },
          ],
        },
      })
    )
    await page.goto('/coach')
    const table = page.getByTestId('analyst-table')
    await openTable(table, locale)
    await expect(table.getByText(locale === 'fr' ? 'Tours enregistrés du 2026-12-13 sur les mêmes tronçons' : 'Recorded laps of 2026-12-13 on the same stretches')).toBeVisible()
    const rows = table.locator('tbody tr')
    await expect(rows).toHaveCount(3) // laps 1 and 3 + total
    await expect(rows.nth(0).locator('td').nth(0)).toHaveText('1')
    await expect(rows.nth(1).locator('td').nth(0)).toHaveText('3')
    // lap 3 keeps its real position on today's run (after laps 1 and 2)
    await expect(rows.nth(1).locator('td').nth(1)).toHaveText(locale === 'fr' ? '3,88–6,32' : '3.88–6.32')
    await expect(table.getByRole('columnheader').nth(3)).toContainText(locale === 'fr' ? 'même route' : 'same road')
    // Sunday had no recorded laps: the table says its times were computed from its GPS track
    await expect(table).toContainText(locale === 'fr' ? 'calculés à partir de sa propre trace GPS' : 'computed from its own GPS track')
    // the analysis context block is never rendered
    await expect(page.getByText('sportai-context')).toHaveCount(0)
    await expect(page.getByText('550e8400-e29b-41d4-a716-4466554400d0')).toHaveCount(0)
    await guards(page, project, { checkNav: locale === 'en' })
    await showTable(table)
    await shot(page, project, `compare-same-stretch-${locale}`)
  })
}

for (const locale of ['en', 'fr'] as const) {
  test(`comparisons open on a chart: toggle runs, bars or curves, zoom on some laps, table on demand (${locale})`, async ({ page, context, baseURL }, testInfo) => {
    const project = testInfo.project.name
    if (locale === 'fr') await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
    const replies = compareReplies(locale)
    await page.route('**/api/ai/chat/history*', (r) =>
      r.fulfill({
        json: {
          sessionId: 's1',
          messages: [
            { id: 'h1', role: 'user', content: locale === 'fr' ? 'Compare mes tours tour par tour' : 'Compare my laps lap by lap', created_at: '2026-12-10T10:00:00Z' },
            { id: 'h2', role: 'assistant', content: replies.laps, created_at: '2026-12-10T10:00:05Z' },
          ],
        },
      })
    )
    await page.goto('/coach')
    const figure = page.getByTestId('analyst-table')
    const chart = figure.getByTestId('analyst-chart')
    await expect(chart).toBeVisible()
    await expect(chart).toHaveAttribute('data-kind', 'line')
    // one curve per run (3 runs)
    await expect(chart.locator('.recharts-line')).toHaveCount(3)
    await expect(figure.locator('table')).toHaveCount(0)
    await guards(page, project, { checkNav: locale === 'en' })
    await showTable(figure)
    await shot(page, project, `chart-lines-${locale}`)

    // hide one run, then show it again
    const toggle = figure.getByRole('button', { name: locale === 'fr' ? 'Afficher ou masquer 2026-11-24' : 'Show or hide 2026-11-24' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(chart.locator('.recharts-line')).toHaveCount(2)
    // the last visible run cannot be hidden
    await figure.getByRole('button', { name: locale === 'fr' ? 'Afficher ou masquer 2026-12-08' : 'Show or hide 2026-12-08' }).click()
    const lastOne = figure.getByRole('button', { name: locale === 'fr' ? 'Afficher ou masquer 2026-11-10' : 'Show or hide 2026-11-10' })
    await lastOne.click()
    await expect(lastOne).toHaveAttribute('aria-pressed', 'true')
    await expect(chart.locator('.recharts-line')).toHaveCount(1)
    await toggle.click()
    await figure.getByRole('button', { name: locale === 'fr' ? 'Afficher ou masquer 2026-12-08' : 'Show or hide 2026-12-08' }).click()
    await expect(chart.locator('.recharts-line')).toHaveCount(3)

    // bars instead of curves
    await figure.getByRole('button', { name: locale === 'fr' ? 'Barres' : 'Bars', exact: true }).click()
    await expect(chart).toHaveAttribute('data-kind', 'bar')
    await expect(chart.locator('.recharts-bar-rectangle').first()).toBeVisible()
    await shot(page, project, `chart-bars-${locale}`)

    // zoom: drag the brush's left handle to the right
    const handle = chart.locator('.recharts-brush-traveller').first()
    const box = (await handle.boundingBox())!
    const brushBox = (await chart.locator('.recharts-brush').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + brushBox.width * 0.45, box.y + box.height / 2, { steps: 8 })
    await page.mouse.up()
    const status = figure.getByTestId('chart-zoom')
    await expect(status).toContainText(locale === 'fr' ? 'Affichage de' : 'Showing')
    await shot(page, project, `chart-zoom-${locale}`)
    await figure.getByRole('button', { name: locale === 'fr' ? 'Tout afficher' : 'Show all' }).click()
    await expect(status).toHaveCount(0)

    // the exact numbers stay one tap away
    await openTable(figure, locale)
    await expect(figure.locator('tbody tr').first()).toContainText('5:30 /km')
    await figure.getByRole('button', { name: locale === 'fr' ? 'Graphique' : 'Chart', exact: true }).click()
    await expect(chart).toBeVisible()
  })
}

/** Browsers without real full screen or orientation lock (iPhone, headless Chromium): record the calls and refuse the lock. */
async function stubFullscreen(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __fs: number; __locks: string[]; __unlocks: number }
    w.__fs = 0
    w.__locks = []
    w.__unlocks = 0
    HTMLElement.prototype.requestFullscreen = function () {
      w.__fs++
      return Promise.resolve()
    }
    ;(ScreenOrientation.prototype as unknown as { lock: (o: string) => Promise<void> }).lock = function (o: string) {
      w.__locks.push(o)
      return Promise.reject(new DOMException('not allowed', 'NotSupportedError'))
    }
    ScreenOrientation.prototype.unlock = function () {
      w.__unlocks++
    }
  })
}

async function openCompareChat(page: Page, locale: 'en' | 'fr') {
  const replies = compareReplies(locale)
  await page.route('**/api/ai/chat/history*', (r) =>
    r.fulfill({
      json: {
        sessionId: 's1',
        messages: [
          { id: 'h1', role: 'user', content: locale === 'fr' ? 'Compare mes tours tour par tour' : 'Compare my laps lap by lap', created_at: '2026-12-10T10:00:00Z' },
          { id: 'h2', role: 'assistant', content: replies.laps, created_at: '2026-12-10T10:00:05Z' },
        ],
      },
    })
  )
  await page.goto('/coach')
}

for (const [orientation, viewport] of [
  ['project viewport', null],
  ['landscape phone 844x390', { width: 844, height: 390 }],
] as const) {
  for (const locale of ['en', 'fr'] as const) {
    test.describe(`full screen, ${orientation}, ${locale}`, () => {
      if (viewport) test.use({ viewport })
      test(`chart and table open full screen in landscape (${locale})`, async ({ page, context, baseURL }, testInfo) => {
        const project = testInfo.project.name
        const tag = viewport ? 'landscape-phone' : 'project'
        if (locale === 'fr') await context.addCookies([{ name: 'lang', value: 'fr', url: baseURL! }])
        await stubFullscreen(page)
        await openCompareChat(page, locale)
        const figure = page.getByTestId('analyst-table')
        const open = figure.getByRole('button', { name: locale === 'fr' ? 'Plein écran' : 'Full screen' })
        await expect(figure.getByTestId('analyst-chart')).toBeVisible()
        await open.click()

        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        const vp = page.viewportSize()!
        const portrait = vp.height > vp.width
        // The rotation is applied once the (refused) lock attempt has settled.
        await expect(dialog).toHaveAttribute('data-rotated', portrait ? 'true' : 'false')
        expect(await page.evaluate(() => (window as unknown as { __fs: number }).__fs)).toBe(1)
        expect(await page.evaluate(() => (window as unknown as { __locks: string[] }).__locks)).toEqual(['landscape'])
        await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')
        // Only one chart is mounted and it has a real landscape size (layout box, before the turn).
        const chart = dialog.getByTestId('analyst-chart')
        await expect(page.getByTestId('analyst-chart')).toHaveCount(1)
        await expect(chart.locator('.recharts-line')).toHaveCount(3)
        const size = await chart.evaluate((el) => ({ w: (el as HTMLElement).offsetWidth, h: (el as HTMLElement).offsetHeight }))
        expect(size.w).toBeGreaterThan(size.h)
        expect(size.h).toBeGreaterThan(100)
        // On screen: a rotated phone fills the portrait screen with the box turned; otherwise no transform.
        const transform = await dialog.getByTestId('analyst-fullscreen-box').evaluate((el) => getComputedStyle(el).transform)
        if (portrait) expect(transform).not.toBe('none')
        else expect(transform).toBe('none')
        await guards(page, project, { checkNav: false })
        await shot(page, project, `fullscreen-chart-${tag}-${locale}`)

        // chips, bars and the Chart/Table toggle keep working inside the overlay
        await dialog.getByRole('button', { name: locale === 'fr' ? 'Barres' : 'Bars', exact: true }).click()
        await expect(chart).toHaveAttribute('data-kind', 'bar')
        await dialog.getByRole('button', { name: locale === 'fr' ? 'Afficher ou masquer 2026-11-24' : 'Show or hide 2026-11-24' }).click()
        await dialog.getByRole('button', { name: locale === 'fr' ? 'Tableau' : 'Table', exact: true }).click()
        const scroll = dialog.getByTestId('analyst-fullscreen-scroll')
        await expect(scroll.locator('tbody tr').first()).toContainText('/km')
        // header row and first column are sticky
        await expect(scroll.locator('thead th').first()).toHaveCSS('position', 'sticky')
        await expect(scroll.locator('tbody tr').first().locator('td').first()).toHaveCSS('position', 'sticky')
        await shot(page, project, `fullscreen-table-${tag}-${locale}`)

        // close with the button: overlay gone, scroll restored, orientation unlocked, focus back on the button
        await dialog.getByRole('button', { name: locale === 'fr' ? 'Quitter le plein écran' : 'Close full screen' }).click()
        await expect(dialog).toHaveCount(0)
        await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
        await expect(open).toBeFocused()
        expect(await page.evaluate(() => (window as unknown as { __unlocks: number }).__unlocks)).toBeGreaterThan(0)
        // the view chosen in full screen (table) is kept inline
        await expect(figure.locator('tbody tr').first()).toBeVisible()
        await expect(figure.getByTestId('analyst-chart')).toHaveCount(0)

        // Escape closes too
        await open.click()
        await expect(dialog).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
      })
    })
  }
}

test('turning the phone to landscape while open drops the rotation, and back to portrait applies it', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone viewport only')
  await stubFullscreen(page)
  await openCompareChat(page, 'en')
  await page.getByTestId('analyst-table').getByRole('button', { name: 'Full screen' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAttribute('data-rotated', 'true')
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(dialog).toHaveAttribute('data-rotated', 'false')
  await expect(dialog.getByTestId('analyst-chart').locator('.recharts-line')).toHaveCount(3)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(dialog).toHaveAttribute('data-rotated', 'true')
})

test('a portrait desktop window is not rotated', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-1280x800', 'desktop project only')
  await page.setViewportSize({ width: 500, height: 900 })
  await stubFullscreen(page)
  await openCompareChat(page, 'en')
  await page.getByTestId('analyst-table').getByRole('button', { name: 'Full screen' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.waitForTimeout(300)
  await expect(dialog).toHaveAttribute('data-rotated', 'false')
})

test('the rotated chart leaves out the brush, which comes back in landscape', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile'), 'phone viewport only')
  await stubFullscreen(page)
  await openCompareChat(page, 'en')
  await page.getByTestId('analyst-table').getByRole('button', { name: 'Full screen' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAttribute('data-rotated', 'true')
  await expect(dialog.locator('.recharts-brush')).toHaveCount(0)
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(dialog).toHaveAttribute('data-rotated', 'false')
  await expect(dialog.locator('.recharts-brush')).toHaveCount(1)
})

test('leaving browser full screen closes the overlay', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLElement.prototype.requestFullscreen = function () {
      Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => this })
      document.dispatchEvent(new Event('fullscreenchange'))
      return Promise.resolve()
    }
  })
  await openCompareChat(page, 'en')
  await page.getByTestId('analyst-table').getByRole('button', { name: 'Full screen' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null })
    document.dispatchEvent(new Event('fullscreenchange'))
  })
  await expect(dialog).toHaveCount(0)
})

test('a table with an invalid chart falls back to the table', async ({ page }) => {
  const table = {
    version: 1, title: 'Fallback', columns: [{ key: 'a', label: 'Lap' }], rows: [{ kind: 'normal', cells: { a: '1' } }],
    chart: { version: 1, metric: 'pace', perUnit: 'km', xLabel: 'Lap', kind: 'bar', categories: ['1'], series: [{ key: 'x', label: 'X', values: [null] }] },
  }
  await page.route('**/api/ai/chat/history*', (r) =>
    r.fulfill({ json: { sessionId: 's1', messages: [{ id: 'h1', role: 'assistant', content: '```sportai-table\n' + JSON.stringify(table) + '\n```', created_at: '2026-12-10T10:00:05Z' }] } })
  )
  await page.goto('/coach')
  const figure = page.getByTestId('analyst-table')
  await expect(figure.locator('table')).toBeVisible()
  await expect(figure.getByTestId('analyst-chart')).toHaveCount(0)
  await expect(figure.getByRole('button', { name: 'Chart', exact: true })).toHaveCount(0)
})

test('a markdown table the model writes renders as a styled HTML table that scrolls sideways', async ({ page }, testInfo) => {
  const project = testInfo.project.name
  const md = [
    'Here are your fastest laps:',
    '',
    '| N° | Distance | Temps | Allure | FC moy. | FC max | Cadence | Dénivelé |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    '| 1 | 1,00 km | 5:18 | 5:18 /km | 155 | 163 | 170 | 4 m |',
    '| 2 | 1,00 km | 5:21 | 5:21 /km | 156 | 164 | 171 | 6 m |',
    '| 3 | 1,00 km | 5:22 | 5:22 /km | 157 | 165 | 171 | 3 m |',
    '',
    'Lap 1 was the fastest.',
  ].join('\n')
  await page.route('**/api/ai/chat/history*', (r) =>
    r.fulfill({
      json: {
        sessionId: 's1',
        messages: [
          { id: 'h1', role: 'user', content: 'Show it as a table', created_at: '2026-12-10T10:00:00Z' },
          { id: 'h2', role: 'assistant', content: md, created_at: '2026-12-10T10:00:05Z' },
        ],
      },
    })
  )
  await page.goto('/coach')
  const table = page.locator('.markdown table')
  await expect(table).toBeVisible()
  await expect(table.getByRole('columnheader')).toHaveCount(8)
  await expect(table.locator('tbody tr')).toHaveCount(3)
  await expect(table.getByRole('cell', { name: '5:18 /km' })).toBeVisible()
  // numeric columns keep the markdown alignment
  await expect(table.locator('tbody tr').first().locator('td').nth(2)).toHaveCSS('text-align', 'right')
  // no pipe characters shown as text
  await expect(page.getByText('|---')).toHaveCount(0)
  await guards(page, project)
  await shot(page, project, 'markdown-table')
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
