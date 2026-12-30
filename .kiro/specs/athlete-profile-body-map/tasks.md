# Athlete Profile, Nutrition Targets and Body Map — Tasks

> One PR per phase, each from its own worktree on a new branch off the latest `origin/main`.
> Before each PR: lint, `npx tsc --noEmit`, vitest in `app/`. UI PRs add Playwright specs and
> committed screenshots in `docs/pr-screenshots/<feature>/`. Migrations are applied manually.

## Phase 1 — Athlete parameters and consent
- [ ] Migration `035_athlete_metrics.sql`: profile columns, `athlete_metrics`, owner RLS, bounds (Req 1, 2, 7.1, 7.4, 7.7).
- [ ] `lib/athlete/formulas.ts` and tests against published values (Req 8.2).
- [ ] `lib/athlete/validate.ts`: bounds and 10% deviation rule, with tests (Req 2.5, 2.6).
- [ ] `lib/athlete/metrics.ts` and `observed-hr.ts` (Req 2.1–2.3).
- [ ] API `/api/athlete/metrics` with server-side deviation check.
- [ ] Settings UI: parameters form, source badges, deviation dialog, HR zones, consent screen (fr/en).
- [ ] `docs/athlete-formulas.md` with references and limits (Req 8.1).
- [ ] `lib/privacy/ai-context.ts` with allow-list test (Req 7.2, 7.3).
- [ ] Export and delete endpoints (Req 7.5).

## Phase 2 — Nutrition targets
- [ ] Targets from formulas wired into `lib/ai/data/nutrition.ts` and `day-type.ts` (Req 3).
- [ ] Low energy availability flag, hidden when inputs are missing (Req 3.4).
- [ ] Nutrition UI shows ranges with formula tooltips.

## Phase 3 — 2D body map and soreness
- [ ] Migration `036_region_soreness.sql` (Req 4).
- [ ] `lib/body/regions.ts`, `exposure.ts` with tests.
- [ ] SVG front/back, female/male, `RegionSheet`, accessible `RegionList`.
- [ ] Exposure hint layer, visually distinct from soreness.
- [ ] Day-after prompt for hard or long sessions (Req 4.6).

## Phase 4 — Injuries, medical warning, planning
- [ ] Migration `037_injuries.sql` (Req 5).
- [ ] Injury form, status, pain log and trend.
- [ ] Medical warning: first-use modal, persistent line, `red-flags.ts` banner, coach sentence in code (Req 5.4).
- [ ] Sports-medicine review of red-flag wording. Do not ship before this.
- [ ] `replan-rules.ts` rules and agent context, athlete confirms every change (Req 5.5, 6).

## Later (not in scope)
- 3D body model reusing the region IDs.
- Optional private cycle log, only if the athlete asks and evidence supports a benefit.
