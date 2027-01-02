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
- `region_soreness` (`037_region_soreness.sql`, Phase 3): see "Phase 3 design" below. The side is
  part of the region id, so the earlier `(region, side)` pair became one `region` column.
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

## Phase 3 design (proposed 2027-01, for the requester to review)

Requirement text is Req 4.7 to 4.16. No code and no migration file are in this PR.

### Region list

Ids are stable. `view` is where the region is drawn: `F` front, `B` back, `FB` both (the same id,
drawn on both views). The IOC column is the body area of IOC 2020 Table 4 ("Recommended categories
of body regions and areas for injuries", Bahr et al. Br J Sports Med 2020;54(7):372-389, read in the
primary text on PMC7146946). The table also gives the OSIICS and SMDCS code letter of each area;
the app uses the area names only, never the codes.

| Id (left and right where noted) | Label (en) | View | IOC 2020 region / body area (confirmed) |
|---|---|---|---|
| `head` | Head | FB | Head and neck / Head |
| `neck` | Neck | FB | Head and neck / Neck |
| `shoulder_{left,right}` | Shoulder | FB | Upper limb / Shoulder |
| `upper_arm_{left,right}` | Upper arm | FB | Upper limb / Upper arm |
| `elbow_{left,right}` | Elbow | FB | Upper limb / Elbow |
| `forearm_{left,right}` | Forearm | FB | Upper limb / Forearm |
| `wrist_{left,right}` | Wrist | FB | Upper limb / Wrist |
| `hand_{left,right}` | Hand | FB | Upper limb / Hand (includes fingers and thumb) |
| `chest` | Chest | F | Trunk / Chest |
| `abdomen` | Abdomen | F | Trunk / Abdomen |
| `thoracic_spine` | Upper and mid back | B | Trunk / Thoracic spine |
| `lumbosacral` | Lower back | B | Trunk / Lumbosacral |
| `buttock_{left,right}` | Buttock | B | Trunk / Lumbosacral (Table 4 includes the buttocks in lumbosacral) |
| `hip_groin_{left,right}` | Hip and groin | F | Lower limb / Hip/groin |
| `thigh_front_{left,right}` | Front of thigh | F | Lower limb / Thigh (includes quadriceps) |
| `thigh_back_{left,right}` | Back of thigh | B | Lower limb / Thigh (includes hamstrings) |
| `knee_{left,right}` | Knee | FB | Lower limb / Knee |
| `lower_leg_front_{left,right}` | Shin | F | Lower limb / Lower leg |
| `lower_leg_back_{left,right}` | Calf | B | Lower limb / Lower leg (includes calf and Achilles tendon) |
| `ankle_{left,right}` | Ankle | FB | Lower limb / Ankle |
| `foot_{left,right}` | Foot | FB | Lower limb / Foot |

Count: 6 midline + 15 two-sided ids × 2 = 36 ids. (15 = 11 single + 4 front or back split.)
French labels are written with the consent text review and are listed in `lib/body/regions.ts`.
Every IOC body area has at least one id, except "Region unspecified" and "Multiple regions", which a
map does not need. The buttock and the thigh and lower-leg splits are finer than the IOC areas: each
id maps to exactly one IOC area (the `ioc_area` field in `regions.ts`), so ratings can be grouped
by IOC area.

Female and male silhouettes use the same ids and hit areas (Req 4.1). Only the drawn outline differs.

### Exposure hint, sub-areas and the table

`lib/body/exposure.ts` holds the table of Req 4.11 as data: `sport_type → [{ region, muscle }]`.

| Muscle | Drawn inside | Running | Cycling |
|---|---|---|---|
| quadriceps | `thigh_front_{left,right}` | yes (Hamner 2010) | app choice, off until approved |
| gastrocnemius | `lower_leg_back_{left,right}` | yes (Hamner 2010) | no |
| soleus | `lower_leg_back_{left,right}` | yes (Hamner 2010) | no |

Hamner 2010 is a simulation of running at set speeds. It ranks which muscle groups contribute most
to braking, propulsion and support. It does not measure soreness, damage or load over a session.
The label therefore says "estimated load" and the text says "do most of the work". The hint is
computed in the browser from the session's `sport_type`. It has no table, no API and no AI path.
A unit test fails if the table lists any muscle other than the three, or any `sport_type` not in
`SportType`.

### Day-after prompt

`dayAfterPromptDue` in `lib/body/exposure.ts` (pure, as built in #114): input is the list of sessions done on day D (`sport_type`,
`session_type`, `target_duration_s`, `target_hr_zone`, `status`) and today's local date. Output is
`{ due: boolean, subAreas }`. `due` is true when today is D + 1 and
`classifyDayType(sessions)` is `long` or `quality`, or any session is `isHardSession`. Both
functions exist already, so the prompt reuses their thresholds (run 75 min, ride 120 min, football
120 min, other 90 min, 150 min in a day, HR zone 4 or higher, and the `HARD_TYPE` words). No new
number is added. "Done" means the activity was recorded (Strava or upload), matched to the
planned session when one exists. Dismissal is `localStorage` only.

### Data model: migration `037_region_soreness.sql` (built in #114)

`036` is taken by `036_strava_token_grants.sql` (checked with `ls supabase/migrations`).

Table `public.region_soreness`:

| Column | Type | Rule |
|---|---|---|
| `id` | `uuid` | `PRIMARY KEY DEFAULT gen_random_uuid()` |
| `user_id` | `uuid NOT NULL` | `REFERENCES auth.users(id) ON DELETE CASCADE` (Req 7.7) |
| `local_date` | `date NOT NULL` | athlete's local day, chosen by the server from the request, not `now()` |
| `region` | `text NOT NULL` | `CHECK (region IN (` the 36 ids `))` |
| `value` | `smallint NOT NULL` | `CHECK (value BETWEEN 0 AND 10)` |
| `created_at`, `updated_at` | `timestamptz NOT NULL DEFAULT now()` | `set_updated_at` trigger as in 035 |

`UNIQUE (user_id, region, local_date)`: one value per region per day. Index
`(user_id, local_date DESC)` for "latest per region" and for the last-7-days AI read. No `note` column.
No side column. The CHECK list equals `REGION_IDS` in `lib/body/regions.ts`, held equal by a test, as
`METRIC_BOUNDS` is for 035.

Consent trigger `region_soreness_require_consent`, same shape as
`athlete_metrics_require_consent` in 035: `BEFORE INSERT OR UPDATE`, `SECURITY INVOKER`,
`SET search_path = public`, raises `check_violation` unless `health_consents` has a row for the
user with `kind = 'health_data'` and `withdrawn_at IS NULL`. Unlike `athlete_metrics`, there is no
exempt value: every row is health data.

RLS, same pattern as 035: RLS on, one SELECT policy `auth.uid() = user_id`, one DELETE policy
`auth.uid() = user_id`. `REVOKE ALL FROM PUBLIC, anon, authenticated`, then
`GRANT SELECT, DELETE TO authenticated` and `GRANT ALL TO service_role`. INSERT and UPDATE go
through `/api/body/soreness` with the service role, which reads the user from
`supabase.auth.getUser()`, checks the region id and bounds (Zod), and relies on the trigger for the
consent check. The requester chose this service-role path (Decision 6); the athlete's client has
no INSERT or UPDATE policy. `REVOKE ALL` on the trigger function, the
`IF NOT EXISTS` and `DROP ... IF EXISTS` idempotence, and `NOTIFY pgrst, 'reload schema'` follow 035.

Where the existing code must change (listed so the implementation PR is not missed):

| File | Change |
|---|---|
| `lib/account/delete-account.ts` (step list near line 106) | add `{ table: 'region_soreness', column: 'user_id' }` |
| `lib/account/full-export.ts` (table list near line 138) | add `region_soreness`, columns `local_date, region, value, created_at, updated_at`, order `local_date, region`, why "owner SELECT (037)" |
| `lib/account/migrations-cascade.test.ts` | add `region_soreness` to the expected list |
| `lib/privacy/export.ts` | add `region_soreness` to `HealthExport`, with columns listed |
| `lib/privacy/delete.ts` | add scope `{ scope: 'soreness', region?, date? }` and include soreness in `all` |
| `lib/athlete/consent.ts` and `app/api/athlete/consent/route.ts` | withdrawing `health_data` also deletes all `region_soreness` rows (as it does for `athlete_metrics`) |
| `lib/privacy/ai-context.ts` | add `soreness` to `AI_CONTEXT_KEYS` (see below) |

Export scope: every row of the athlete, as `{ local_date, region, value, created_at, updated_at }`. Delete
scopes: one region on one day, one region on all days, everything (`all`). Account deletion: the
cascade removes the rows and `delete-account.ts` lists the table explicitly as it does for
`athlete_metrics`. Admin screens never select from it (tested, Design "Privacy design").

### AI context

Soreness goes to the AI only when `hasAiShareConsent` is true (the same check as today). The
added key is `soreness: [{ region, value }]`, built key by key in `buildAiHealthContext`, for the
ratings of the last 7 days, latest rating per region. No date, no time, no note, no user id. The
rendered line reads, for example, "Soreness rated by the athlete (0-10): thigh_front_left 6".
`health_data` alone never allows it. `ai-context.test.ts` gets a case for "no consent, nothing" and
one for "extra columns never pass". The 7-day window is an app choice, accepted by the requester (Decision 5).

### Free-text note: trade-off and default

| | No note (default) | Short note (up to 200 characters) |
|---|---|---|
| Privacy | Nothing free-form is stored. Nothing can leak by mistake. | Free text can hold names, diagnoses or anything else. It is health data of unknown content. |
| Use to the athlete | A number only. | Can record context ("after the hill repeats"). |
| AI | Not applicable. | Must be excluded by code and by a test, as Req 7.3 requires. |
| Export, delete | Same as other columns. | Same, and the note needs its own log scrub (Req 7.6). |

The default is no note. If the requester wants one, the note is stored, exported and deleted with
its row, and is never sent to the AI (the allow-list cannot reach it).

### Medical warning placement (Phase 3)

| Where | What |
|---|---|
| First open of the body map | A modal the athlete acknowledges. One shared acknowledgement with Phase 4. Stored in `localStorage` in Phase 3 (no health data), moved to an account record in Phase 4 if needed. |
| Persistent line, bottom of the body map and of the region sheet | "This app does not diagnose. If pain persists or worsens, see a doctor or physiotherapist." |
| Exposure hint | Its own sentence (Req 4.11). It does not repeat the medical line. |
| Red-flag banner | Not in Phase 3. `lib/body/red-flags.ts` and its review by a sports-medicine professional stay in Phase 4. |

The line is plain text with no icon of alarm and no colour from the soreness scale. The wording
was fixed in Req 5.4 and is reused unchanged. The acknowledgement is kept in the browser only
(`localStorage`, Decision 7); no account record.

### Attribution

`components/body-map/Attribution.tsx` renders the line of Req 4.16 under the map and on the credits
page. The text lives in the en and fr dictionaries.

### Phase 3 tests

Vitest: region ids unique and equal to the SQL CHECK list; every label has en and fr; exposure
table lists only the three muscles and valid `sport_type` values; `dayAfterPromptDue` cases (long run
yesterday, tempo, gym only, rest, two easy sessions totalling 150 min, today is D + 2); soreness
route rejects 11, -1, 1.5, unknown region, missing consent (403), and ignores a `user_id` in the
body; `ai-context` allow-list; export and delete include the table. Playwright: rate a region from
the list and from the SVG, consent missing, hint layer visibly different, 360 px viewport, keyboard
only, fr and en.
