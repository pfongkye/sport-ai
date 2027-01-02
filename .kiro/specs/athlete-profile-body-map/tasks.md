# Athlete Profile, Nutrition Targets and Body Map — Tasks

> One PR per phase, each from its own worktree on a new branch off the latest `origin/main`.
> Before each PR: lint, `npx tsc --noEmit`, vitest in `app/`. UI PRs add Playwright specs and
> committed screenshots in `docs/pr-screenshots/<feature>/`. Migrations are applied manually.

## Phase 1 — Athlete parameters and consent
- [x] Migration `035_athlete_metrics.sql`: profile columns, `health_consents`, `athlete_metrics`, owner RLS, bounds, consent trigger (Req 1, 2, 7.1, 7.4, 7.7).
- [x] `lib/athlete/formulas.ts` and tests against published values (Req 8.2). For the Daniels-Gilbert race-equivalence equations, test five spot values (for example VDOT 50 gives a 5 km near 19:57 and a marathon near 3:10:49) with a 0.3% tolerance. Do not copy the published table into the repo (Req 10.2).
- [x] `lib/athlete/validate.ts`: bounds and 10% deviation rule, with tests (Req 2.5, 2.6).
- [x] `lib/athlete/metrics.ts` and `observed-hr.ts` (Req 2.1–2.3).
- [x] API `/api/athlete/metrics` with server-side deviation check.
- [x] Settings UI: parameters form, source badges, deviation dialog, HR zones, consent screen (fr/en).
- [x] `docs/athlete-formulas.md` with references and limits (Req 8.1).
- [x] `lib/privacy/ai-context.ts` with allow-list test (Req 7.2, 7.3).
- [x] Export and delete endpoints (Req 7.5).
- [x] `RecommendationNote` component and wording test, estimate vs athlete-entered labels (Req 9).
- [x] Licence pass: code comments with citations, no pasted source text, neutral UI names (Req 10).

## Phase 2 — Nutrition targets
- [x] Targets from formulas wired into `lib/ai/data/nutrition.ts` and `day-type.ts` (Req 3). (#108: ranges from ACSM/AND/DC 2016 Table 2; population weight estimate when no weight.)
- [x] Energy availability value with the 45 and 30 reference points and no pass/fail verdict, hidden when inputs are missing. Unit test: stand's example gives 39.6 (Req 3.4). (#106 service, #108 card on the nutrition page, #111 Strava range and position indicator.)
- [x] Hydration as typical ranges plus the sweat-rate method, never above sweat rate (Req 3.5). (#108)
- [x] Check for a newer ACSM/AND/DC position, since the 2016 stand runs to 2019 (Req 9.5).
  Checked 31 Dec 2026: no newer version is published. An update to the 2016 stand was approved in
  2026 and authors were being recruited (ACSM Science Spotlight, May/June 2026:
  https://acsm.org/science-spotlight-may-2026/ ; Dietitians of Canada call for a lead author,
  12 May 2026: https://www.dietitians.ca/News/2026).
  - [ ] Re-check when the update is published, and update the ranges and `references.md` then.
- [x] Nutrition UI shows ranges with formula tooltips. (#108, the "Formula and source" disclosure.)

## Phase 3 — 2D body map and soreness
> Licences checked 31 Dec 2026 (references.md "Licences of lists and artwork"): OSIICS usable with acknowledgement; OSTRC questions only in our own words unless permission is obtained.
- [ ] Migration `037_region_soreness.sql` (Req 4).
- [ ] `lib/body/regions.ts`, `exposure.ts` with tests.
- [ ] SVG front/back, female/male, `RegionSheet`, accessible `RegionList`.
- [ ] Exposure hint layer, visually distinct from soreness.
- [ ] Day-after prompt for hard or long sessions (Req 4.6).

## Phase 4 — Injuries, medical warning, planning
- [ ] Migration `038_injuries.sql` (Req 5).
- [ ] Injury form, status, pain log and trend.
- [ ] Medical warning: first-use modal, persistent line, `red-flags.ts` banner, coach sentence in code (Req 5.4).
- [ ] Sports-medicine review of red-flag wording. Do not ship before this.
- [ ] `replan-rules.ts` rules and agent context, athlete confirms every change (Req 5.5, 6).

## Later (not in scope)
- 3D body model reusing the region IDs.
- Optional private cycle log, only if the athlete asks and evidence supports a benefit.
