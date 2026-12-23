# Shipping only the necessary code to the client

Question: with route suggestions and nutrition limited to a list of emails, how do we send only the
code an athlete needs to the browser? Numbers below were measured on this repo (Next.js 16.3.2,
Turbopack, `next build` then `next start`, headless Chromium, JS bodies after decompression).

## What the repo does

1. **Decide on the server before rendering.** `lib/features/server.ts` reads `FEATURE_ROUTES_EMAILS` and
   `FEATURE_NUTRITION_EMAILS` and imports `server-only`, so importing it from a client component fails
   the build. The lists never reach a client module: `(app)/layout.tsx` turns them into booleans
   (`EnabledFeatures`) and passes those as props to `Sidebar` and `MobileNav`. `settings/page.tsx` does the
   same for the sections, the model roles (`rolesForFeatures`) and `AIProviderSettings mealAnalysis`.
2. **Gate the route, not just the link.** `/routes` and `/nutrition` call `requireFeaturePage` first and
   render the 404 page. Their client code (`RouteSuggester`, `NutritionView`, MapLibre) is only
   referenced from those pages, so an athlete who is not listed never receives the page that requests it.
3. **Keep the module behind one door.** Server side, the coach reaches nutrition and ORS only through
   `tools/nutrition.ts` and `tools/routes.ts`, built only when the feature is on. A module that is not
   built is not offered to the model and its prompt text is left out.
4. **Heavy libraries are loaded lazily.** `route-map-frame.tsx` loads MapLibre with `next/dynamic`
   (`ssr: false`); the map chunk is not part of any page's entry JS.
5. **Client-safe files stay free of server imports.** `lib/features/types.ts` and `lib/ai/models.ts` hold
   only names, constants and pure functions.

## Measured (production build)

Chunks per page, read from `.next/server/app/(app)/<page>/page_client-reference-manifest.js`
(39 files, 3.6 MB in `.next/static/chunks`):

| Chunk | Size | Requested by |
|-------|------|--------------|
| MapLibre | 1,063,747 B | no page entry; loaded on demand by map views |
| `RouteSuggester` | 38,167 B | `/routes` only |
| `NutritionView` | 39,508 B | `/nutrition` only |

Network, JS actually downloaded by Chromium (bytes, decompressed):

| Page | Listed athlete | Not listed |
|------|----------------|------------|
| /dashboard | 706,988 (12 files) | 706,988 (12 files) |
| /settings | 735,835 (13 files) | 735,835 (13 files) |
| /nutrition | 749,986 (13 files, includes NutritionView) | 404 page, 703,015 (11 files) |
| /routes | 741,464 (13 files, includes RouteSuggester) | 404 page, 703,015 (11 files) |

Findings:

- Next already splits per route. The nutrition and route code is not in the dashboard or activities
  bundles, with or without the toggle. The toggle makes sure unlisted athletes are never sent to those pages,
  so they never download `NutritionView` (39.5 KB) or `RouteSuggester` (38.2 KB).
- Gating a section inside a page does not shrink that page. On `/settings` the 4.5 KB
  `NutritionPreferences` chunk was downloaded by unlisted athletes too, both with a static import and with
  `next/dynamic` or `await import()` inside the condition. Turbopack lists every client component reachable
  from a page in its manifest and preloads those chunks even when they are not rendered. To really keep a
  component out of a page, move it to its own route (as `/nutrition` is) or to a separate page.
- The client bundle contains no `FEATURE_` string and no email list
  (`grep -rl "FEATURE_" .next/static` finds nothing).
- Not measured: gzip/brotli transfer sizes, `@next/bundle-analyzer` (not installed, no new dependency).
  `next build` prints no per-route sizes with Turbopack, hence the manifest and network method above.

## Caveats

- **Hiding UI is not security.** Chunks under `/_next/static` are public files. Enforcement is the server
  guard on every `/api/routes/*` and `/api/nutrition/*` handler (404) and on the two pages. Do not put
  anything secret in a gated client module.
- Turning a feature off removes nothing from the database. Recipes, meal logs, preferences, saved routes
  and per-role model overrides stay and are visible again once the email is listed.
- Fail closed: both variables unset means both modules are off for everyone.

## How to verify again

```bash
cd app
# Offline, next/font cannot reach Google; give Next a mock response file (see AGENTS.md #116):
NEXT_FONT_GOOGLE_MOCKED_RESPONSES=/path/to/font-mock.js npm run build
grep -rl "FEATURE_" .next/static                    # expect nothing
grep -l "NutritionView" .next/static/chunks/*.js    # which chunk holds a module
```

Then run `next start` against `e2e/support/stub-supabase.mjs` and compare the JS requested for a listed
and an unlisted session (tokens `e2e-both` and `e2e-nofeat-*`).
