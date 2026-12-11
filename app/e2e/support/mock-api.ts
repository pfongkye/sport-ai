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
  await page.route('**/api/integrations/strava/**', (r) => r.fulfill({ json: { activities: [] } }))
}
