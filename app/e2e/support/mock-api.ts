import type { Page } from '@playwright/test'
import { SUGGESTED_ROUTE } from './fixtures.mjs'

// 1x1 transparent PNG, used for map tiles so screenshots are deterministic and offline.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

/** Stand-in for a generated recipe image (96x64 plate on a neutral surface). No image provider is ever called in e2e. */
export const RECIPE_IMAGE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAABiUlEQVR4nO3bMQ7CMBAEwLyOJ0YUvISaghdQUlPwCPpEOOfz7tqGla6MEt9obSuJvKzni6tQS/cRDF4GMpCBDPSvQPfbNV5/BFTl0l1KCtRI04VJBPStz/frGamOTAqgtEtEanogFE2BaVYgBo2eiQXE1pEZUYA0OhojOlBtw4/1tKkqowmAgjrfmk8AUY3AQFU6QCCeERIoMbMiHHEyhhEFCLviVGVqXKDD+KSbzwGhjPBAhaQIgOAhwgBF4qMHghiBgcoLjQYIGyIFEJzj8IKxgOK7ux6o3QgJdJh8GRAwRL8ARJ1lBjLQyEAyDgMZyEAGMpCB4EAkjt/Z5g00BNA0U8xv860h0gO1tzY9EHV+4YH8TToZoi5AkL78X0wFdBgi6qpEig8LKG6EBYLHBwyUMILsWTwdPFDcCLUkU3UoQIkcNQLxdBRACaOq2jxrDiCZEVuHCCQwEuhwgXhMGhoR0N6ohWl/K/bgfdpnDKAyU6JkY/aJw/GAclK9BulTzwYykIEMNHB9AIvOQln9EUt7AAAAAElFTkSuQmCC',
  'base64'
)

const SUGGESTED_ROUTE_RESULT = {
  routeId: SUGGESTED_ROUTE.id,
  requestedDistanceM: 10000,
  distanceM: SUGGESTED_ROUTE.distanceM,
  ascentM: SUGGESTED_ROUTE.ascentM,
  descentM: SUGGESTED_ROUTE.descentM,
  terrain: 'flat',
  bbox: [-0.5792, 44.83, -0.565, 44.84],
  geometry: SUGGESTED_ROUTE.geometry,
  elevationProfile: [
    { distM: 0, eleM: 10 },
    { distM: 5000, eleM: 30 },
    { distM: 10120, eleM: 12 },
  ],
  start: { lng: -0.5792, lat: 44.8378, label: 'Bordeaux' },
  distanceWithinTolerance: true,
}

const FOODS: Record<string, { per100: [number, number, number, number, number] }> = {
  'cooked rice': { per100: [130, 2.7, 28, 0.3, 0.4] },
  'riz cuit': { per100: [130, 2.7, 28, 0.3, 0.4] },
  egg: { per100: [143, 12.6, 0.7, 9.5, 0] },
  'cordon bleu': { per100: [230, 15, 14, 13, 1] },
  'pork sausage': { per100: [300, 15, 1.5, 26, 0] },
  'fried noodles': { per100: [175, 5, 25, 6, 1.5] },
}
const ZERO = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0 }

type MockLog = { id: string; meal_type: string | null; macros: typeof ZERO; items: Array<{ name: string; label?: string }> }

function macrosFor(name: string, grams: number) {
  const f = FOODS[name.trim().toLowerCase()]
  if (!f) return null
  const k = grams / 100
  const [kcal, protein_g, carbs_g, fat_g, fiber_g] = f.per100
  return { kcal: kcal * k, protein_g: protein_g * k, carbs_g: carbs_g * k, fat_g: fat_g * k, fiber_g: fiber_g * k }
}

/** Same shape as IntakeVsTarget (lib/nutrition/service.ts) for the long-run day of the e2e-nutrition tokens: load "high", 6-10 g/kg carbs, 1.2-2 g/kg protein. */
function progressFor(logs: MockLog[], weightKg: number | null) {
  const intake = { ...ZERO, unmatched: 0 }
  for (const l of logs) for (const k of Object.keys(ZERO) as Array<keyof typeof ZERO>) intake[k] += l.macros[k]
  const grams = (min: number, max: number) => (weightKg === null ? null : { min: Math.round(min * weightKg * 10) / 10, max: Math.round(max * weightKg * 10) / 10 })
  const range = (min: number, max: number) => ({ perKg: { min, max }, grams: grams(min, max) })
  const daily = {
    dayType: 'long',
    load: 'high',
    weightKg,
    carbs: range(6, 10),
    protein: range(1.2, 2),
    fatPctOfEnergy: { min: 20, max: 35 },
    formulaId: 'daily_macro_ranges',
    source: 'Thomas, Erdman, Burke. J Acad Nutr Diet 2016;116(3):501-28. doi:10.1016/j.jand.2015.12.006',
  }
  const position = (eaten: number, r: { min: number; max: number } | null) => {
    if (!r) return null
    if (eaten < r.min) return { state: 'below', toMinG: Math.round((r.min - eaten) * 10) / 10, overMaxG: 0 }
    if (eaten > r.max) return { state: 'above', toMinG: 0, overMaxG: Math.round((eaten - r.max) * 10) / 10 }
    return { state: 'within', toMinG: 0, overMaxG: 0 }
  }
  return {
    date: '2025-06-20',
    dayType: 'long',
    weightKg,
    daily,
    intake,
    position: { carbs: position(intake.carbs_g, daily.carbs.grams), protein: position(intake.protein_g, daily.protein.grams) },
    fatPctOfIntakeEnergy: intake.kcal > 0 ? Math.round(((intake.fat_g * 9) / intake.kcal) * 1000) / 10 : null,
    slots: [],
  }
}

/**
 * Stateful stand-in for POST /api/nutrition/analyze and POST|GET|DELETE /api/nutrition/log.
 * `analyzeItems` is what the "model" finds; macros are computed from the tiny table above, like the real server.
 */
export async function mockMealLogging(
  page: Page,
  opts: {
    analyzeItems?: Array<{ name: string; label?: string; grams: number; confidence: number }>
    logs?: MockLog[]
    analyzeStatus?: number
    /** Weight of the athlete (profiles.weight_kg) the mocked progress is computed for. Default: unknown. */
    weightKg?: number | null
  } = {}
) {
  const logs: MockLog[] = [...(opts.logs ?? [])]
  const analyzeItems = opts.analyzeItems ?? [
    { name: 'cooked rice', grams: 150, confidence: 0.9 },
    { name: 'egg', grams: 100, confidence: 0.4 },
  ]
  await page.route('**/api/nutrition/analyze', (r) => {
    if (opts.analyzeStatus && opts.analyzeStatus !== 200)
      return r.fulfill({ status: opts.analyzeStatus, json: { error: 'Could not analyze the meal' } })
    return r.fulfill({
      json: {
        source: 'text',
        items: analyzeItems.map((i) => ({ ...i, food_id: null, macros: macrosFor(i.name, i.grams), matched: !!macrosFor(i.name, i.grams) })),
      },
    })
  })
  await page.route(/\/api\/nutrition\/log(\?.*)?$/, (r) => {
    const req = r.request()
    if (req.method() === 'POST') {
      const body = req.postDataJSON() as { items: Array<{ name: string; label?: string; grams: number }>; meal_type?: string | null }
      const macros = { ...ZERO }
      for (const i of body.items) {
        const m = macrosFor(i.name, i.grams)
        if (m) for (const k of Object.keys(ZERO) as Array<keyof typeof ZERO>) macros[k] += m[k]
      }
      const log: MockLog = { id: `00000000-0000-4000-8000-${String(logs.length + 1).padStart(12, '0')}`, meal_type: body.meal_type ?? null, macros, items: body.items.map((i) => ({ name: i.name, label: i.label })) }
      logs.push(log)
      return r.fulfill({ status: 201, json: { log, items: body.items, totals: macros } })
    }
    if (req.method() === 'DELETE') {
      const id = new URL(req.url()).searchParams.get('id')
      const idx = logs.findIndex((l) => l.id === id)
      if (idx >= 0) logs.splice(idx, 1)
      return r.fulfill({ json: { id, deleted: true } })
    }
    return r.fulfill({ json: { date: '2025-06-20', logs, totals: progressFor(logs, opts.weightKg ?? null).intake, progress: progressFor(logs, opts.weightKg ?? null) } })
  })
}

/** Browser-side mocks: our own /api/* routes (AI, ORS, Strava) and external tiles. */
export async function mockBrowserApis(page: Page) {
  await page.route(/tile\.openstreetmap\.org/, (r) =>
    r.fulfill({ status: 200, contentType: 'image/png', body: PNG })
  )
  await page.route('**/api/ai/chat/sessions', (r) =>
    r.fulfill({
      json: {
        sessions: [
          { id: 's1', title: 'Weekly check-in', created_at: '2025-06-20T08:00:00Z', updated_at: '2025-06-20T08:00:05Z' },
        ],
      },
    })
  )
  await page.route('**/api/ai/chat/memories', (r) => r.fulfill({ json: { memories: [] } }))
  await page.route('**/api/ai/chat/history*', (r) =>
    r.fulfill({
      json: {
        sessionId: 's1',
        messages: [
          { id: 'm1', role: 'user', content: 'How was my week?', created_at: '2025-06-20T08:00:00Z' },
          {
            id: 'm2',
            role: 'assistant',
            content: 'Solid week: **3 sessions**, 31 km. Keep tomorrow easy.',
            created_at: '2025-06-20T08:00:05Z',
          },
        ],
      },
    })
  )
  await page.route('**/api/ai/chat', (r) => r.fulfill({ status: 200, contentType: 'text/plain', body: 'Mocked reply' }))
  await page.route('**/api/routes/suggest', (r) => r.fulfill({ json: { route: SUGGESTED_ROUTE_RESULT } }))
  await page.route('**/api/nutrition/like', (r) =>
    r.fulfill({ json: { recipeId: r.request().postDataJSON().recipeId, liked: r.request().method() === 'POST' } })
  )
  // No images exist yet and none are ever generated in e2e (NUTRITION_IMAGES_DISABLED=1 in playwright.config.ts).
  await page.route(/\/api\/nutrition\/image\?ids=/, (r) => r.fulfill({ json: { ready: [] } }))
  await page.route(/\/api\/nutrition\/image\/[0-9a-f-]+$/, (r) => r.fulfill({ status: 404, body: '' }))
  // Translations never arrive unless a test overrides this route (jobs never run in e2e).
  await page.route(/\/api\/nutrition\/translations\?/, (r) => {
    const ids = (new URL(r.request().url()).searchParams.get('ids') ?? '').split(',').filter(Boolean)
    return r.fulfill({ json: { locale: 'fr', items: ids.map((id) => ({ id, ready: false })) } })
  })
  await page.route('**/api/nutrition/skip', (r) =>
    r.fulfill({ json: { ...r.request().postDataJSON(), skipped: true } })
  )
  await page.route('**/api/nutrition/preferences', (r) =>
    r.fulfill({ json: { preferences: r.request().postDataJSON() ?? null } })
  )
  await mockMealLogging(page)
  await page.route('**/api/integrations/strava/**', (r) => r.fulfill({ json: { activities: [] } }))
}
