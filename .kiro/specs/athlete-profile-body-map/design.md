# Athlete Profile, Nutrition Targets and Body Map — Design

## Existing code this extends

- `profiles` (002): `date_of_birth`, `weight_kg`, `height_cm`. No gender field.
- `daily_checkins` (027): one global `soreness` score, 1–5.
- `activities.max_hr_bpm`.
- `lib/plan/replan-rules.ts`, `lib/ai/workflows/generate-plan.ts`, `lib/ai/data/nutrition.ts`,
  `lib/nutrition/day-type.ts`.
- Settings and onboarding forms read profile fields (`onboarding-form.tsx`).

## Data model (migrations from `035`, idempotent, applied manually like 027)

- `profiles` (035): add `gender text CHECK IN ('female','male','other','unspecified')` and
  `calc_constant text CHECK IN ('female','male')`, allowed only when gender is null, `other` or
  `unspecified`. Both nullable. Existing owner RLS applies.
- `health_consents` (035): `id, user_id, kind IN ('health_data','ai_share'), version, granted_at,
  withdrawn_at`. One row per consent given, at most one active row per athlete and kind. The athlete
  reads own rows; the server writes them. This replaces the consent columns on `profiles` first
  planned here: `profiles` has table-wide grants, so the browser could have set its own consent, and
  columns keep no record of consent given and withdrawn (GDPR Art. 7(1)).
- `athlete_metrics` (035): `(user_id, date, metric, value, source, confirmed_deviation, created_at,
  updated_at)` with `metric IN ('weight_kg','resting_hr','max_hr','body_fat_pct')` and
  `source IN ('formula','activity_observed','athlete_entered','medical_test')`.
  Primary key `(user_id, date, metric)`. The latest row per metric is the current value. Hard
  bounds from Req 2.6 are one `CHECK` constraint, kept equal to `METRIC_BOUNDS` in `validate.ts`
  by a test. The athlete reads and deletes own rows; INSERT and UPDATE are server only, so the
  deviation rule cannot be skipped. A trigger rejects any metric other than weight without an
  active `health_data` consent (Req 7.1).
- `region_soreness(user_id, date, region, side, score smallint 0..10)`, primary key
  `(user_id, date, region, side)`.
- `injuries(id, user_id, region, side, type, onset_date, trigger, status, notes ≤ 500, created_at,
  updated_at, resolved_at)`.
- `injury_logs(id, injury_id, user_id, date, pain smallint 0..10)`.
- All tables: owner-scoped RLS (copy 027 pattern), explicit grants to `authenticated` and
  `service_role`, `ON DELETE CASCADE`, `NOTIFY pgrst, 'reload schema'`.
- `weight_kg` on `profiles` stays and is kept in sync with the latest `athlete_metrics` row to avoid
  breaking `nutrition.ts` and `generate-plan.ts`.

## Code layout

- `lib/athlete/formulas.ts`: pure functions, no I/O. `tanakaMaxHr`, `karvonenZones`,
  `mifflinStJeor`, `cunningham1991` (implemented inside `restingEnergy`), `runningEnergyKcal`, `carbTargetRange`, `proteinRange`,
  `energyAvailability`, `riegel`. Each returns `{ value | range, formula, inputs }`.
- `lib/athlete/metrics.ts`: resolves the current value and its source using the precedence in Req 2.1.
- `lib/athlete/validate.ts`: bounds (Req 2.6) and deviation check (Req 2.5):
  `deviation(reference, next) = |next − reference| / reference`, warns at `>= 0.10`.
  Used by both the form (client) and the API route (server). The server rejects a deviating write
  that lacks `confirmedDeviation: true`.
- `lib/athlete/observed-hr.ts`: highest `max_hr_bpm` in the last 12 months, as a suggestion only.
- `lib/body/regions.ts`: region IDs (OSIICS-based), labels (fr, en), side rules.
- `lib/body/exposure.ts`: activity type → regions table, with source notes.
- `lib/body/red-flags.ts`: pure function from injury logs to `none | advise | urgent`.
- `lib/privacy/ai-context.ts`: the only function that builds health context for AI prompts.
- `lib/privacy/export.ts` and delete helpers.
- `components/body-map/`: `BodyMap` (SVG, front/back, female/male), `RegionSheet`, `RegionList`
  (accessible fallback), `InjuryForm`, `PainTrend` (recharts, already a dependency).
- API routes: `/api/athlete/metrics`, `/api/body/soreness`, `/api/body/injuries`,
  `/api/privacy/export`, `/api/privacy/delete`. All derive the user from `supabase.auth.getUser()`.

## Deviation warning flow

1. The athlete edits a value. The form computes the reference and the deviation.
2. At 10% or more, a dialog shows: the old value, the new value, the percentage, and
   "Please check this value is correct." The athlete chooses "Edit" or "Yes, it is correct".
3. Confirmation sends `confirmedDeviation: true`, stored on the row for traceability.
4. Out-of-bounds values are rejected before this step.

## Recommendation labelling and licensing

- `components/athlete/RecommendationNote.tsx` renders the Req 9.2 sentence. Every screen that shows
  a computed value includes it. A vitest check fails when a screen shows a formula value without it.
- Formula results carry `{ kind: "estimate" | "athlete_entered", range, formula, inputs, source }`.
  The UI reads `kind` to choose the wording, so an estimate can never appear as an athlete's value.
- Source comments name author, year, journal and DOI only. No pasted text, tables or PDFs (Req 10).

## Medical warning placement

First-use acknowledgement modal on the body map and injury screens, a persistent footer line on
injury screens, escalation banner from `red-flags.ts`, and a fixed sentence appended by the coach
agent whenever an active injury is in its context (enforced in code, not left to the prompt).

## Privacy design

- One consent record for storing health fields, one for sharing with AI. Withdrawing the AI consent
  takes effect on the next request.
- `ai-context.ts` is an allow-list. A unit test fails if it outputs date of birth, notes or free text.
- No `console` output of values. Log helper receives ids and counts only.
- Admin queries are tested not to select from the new tables.

## Testing

- Vitest: formulas against published examples, validate and deviation edge cases (exactly 10%,
  just under, zero reference), red-flag rules, `ai-context` allow-list, exposure table integrity.
- Playwright (`app/e2e`): onboarding of parameters, deviation dialog, body map selection, injury
  creation, medical warning, French and English, mobile viewport. Screenshots committed under
  `docs/pr-screenshots/<feature>/`.

## Risks and open points

- Observed max HR from wrist sensors can be wrong, so it is a suggestion only.
- Red-flag thresholds need clinical review before release.
- The exposure mapping is a model-based estimate. It is labelled as such.
- Reference figures were checked on the web, see `references.md`. Items marked "secondary only" or
  "not checked" must be read in the primary text before `docs/athlete-formulas.md` is written.
