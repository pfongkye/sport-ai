# AGENTS.md — Notes for AI agents working in this repo

This file captures hard-won gotchas and conventions so future agents (and humans) don't
re-learn them the hard way. Read this before touching Docker, Supabase, auth, or env config.

> **Maintenance directive** (for agents): whenever you diagnose a non-obvious failure,
> discover a setup step that wasn't documented, or hit anything a future agent would waste
> time re-learning, add it here (and to the README Troubleshooting section if user-facing)
> WITHOUT being asked. Keep entries concise: symptom → cause → fix. Number new gotchas
> sequentially. This is a living memory file.

---

## Project layout

- `app/` — Next.js 16 (App Router, TypeScript, Tailwind 4). All application code.
- `docker/` — Supabase self-hosted stack + the `app` service. Run compose from here.
- `supabase/migrations/` — ordered SQL (`001`–`037`). NOT auto-run on deploy. Apply with the manual GitHub workflow `migrate.yml` (or `deploy/gcp/migrate.sh`), which records files in `schema_migrations`; see `deploy/gcp/CI_DEPLOY.md` "Database migrations". New files must match `^[0-9]{3}_[a-z0-9_]+\.sql$`.
- `.kiro/specs/sportai-coaching-app/` — requirements, design, tasks (source of truth for scope).

Run everything with an explicit env file: `docker compose --env-file .env <cmd>` from `docker/`.

---

## Critical gotchas (in priority order)

### 134. Body map soreness (037): applies MANUALLY before deploy, service-role writes, consent trigger, 36-id CHECK

- Migration `037_region_soreness.sql` applies MANUALLY with the "Apply DB migrations" workflow (`migrate.yml`) BEFORE the deploy. Until then `/api/body/soreness` answers 500 `api.bodySorenessMigrationMissing` (`code: db_migration_missing`). It needs 035 (`health_consents`). Do not use `baseline_through` for it.
- Same pattern as 035: the athlete has SELECT and DELETE (RLS `auth.uid() = user_id`), no INSERT or UPDATE. `POST` and `PUT /api/body/soreness` write with the service role and the session user id only, after Zod (region in the list, whole 0 to 10, date not after the athlete's today) and a consent pre-check (403 `api.bodySorenessConsentRequired`). The trigger `region_soreness_require_consent` rejects any insert or update without an active `health_data` consent, also for the service role.
- The 36 ids in the `region` CHECK must equal `REGION_IDS` in `app/src/lib/body/regions.ts`. `region-soreness-migration.test.ts` ("region CHECK lists the same 36 ids as REGION_IDS in regions.ts") fails otherwise. Ids never change once released. The column is `local_date`, the value column is `value`, and there is no note column.
- Withdrawing `health_data` deletes every `region_soreness` row (`/api/athlete/consent`, response field `deletedSoreness`). `DELETE /api/privacy/delete` has scope `soreness` and `all` removes the rows too. The health export and the full account export list the table with explicit columns. Account deletion cascades from `auth.users` and `USER_TABLES` lists the table.
- The AI gets soreness only through `buildAiHealthContext` (latest rating per region, last 7 days, `ai_share`). `ai-context.ts` is not wired into a prompt yet.
- Fakes for this route must apply `.select(cols)` (see #129).

### 133. Nutrition e2e stub tokens, AI privacy gate, population weight, device calories, stored max HR (#108–#111)

- e2e stub activities for `e2e-nutrition-*-ea-*` tokens honour `source=eq`, `started_at=gte` and `started_at=lt`. Symptom: no activity came back. Cause: the first version cut `lt.` with `slice(4)` but the prefix is 3 chars, so the first digit of the date was lost and every activity was dropped. Fix: `e.slice(prefix.length)`.
- Stub tokens: `e2e-nutrition-` has no weight. `-weight-` sets 72 kg. `-estimate-` has no weight, 175 cm, age 35, male (`-estimate-any-`: gender null). `-ride-` adds a 3 h ride. `-ea-` supplies energy availability inputs: `-ea-fit-`, `-ea-strava-`, `-ea-low-`, `-ea-strava-history-` (six older Strava rides 20–70 days ago).
- Privacy rule for AI nutrition tools (`lib/ai/tools/nutrition.ts`, `aiShareAllowed`, `fuelingForModel`, `intakeForModel`): weight, the population estimate and every gram or ml figure reach the model only with an active `ai_share` consent, because grams reveal the weight. A read error counts as no consent. A new tool that returns weight-derived numbers must go through the same gate.
- Population weight estimate (`lib/athlete/population-weight.ts`): the French interface uses ESTEBAN 2015 by sex. Every other language uses NHANES 2021–2023 Table 10 by sex and 10-year age group. It feeds nutrition grams only, never hydration ml or energy availability. An entered weight always wins.
- Device calories (`lib/athlete/device-calories.ts`): Strava calories are a range [device − resting, device]. FIT and Garmin are gross. The total-or-active check reads 90 days of Strava activities (`DEVICE_HISTORY_DAYS`) and never changes the value. pacompendium.com and PMC return HTTP 403 from the sandbox, so MET values have status `secondary`. Swimming and walking are stored as sport `other` and have no MET mapping.
- Recap and plan text (#109): the stored max HR is never written into plan text or recap. bpm is computed at render time. `scrubStoredMaxHr` runs on delete and on consent withdrawal.

### 132. Auth callback `next` goes through `safeNextPath`

- `app/src/lib/auth/safe-next.ts` (`safeNextPath`) checks the `next` parameter of the auth callback. Only same-origin paths that start with a single `/` pass. Anything else goes to `/dashboard`. The open redirect was fixed in #104.
- Any new redirect parameter must go through `safeNextPath`.

### 131. e2e gotchas from the account export and deletion specs (#103, #104)

- The allow-list is on in e2e and cached 30 s. A test athlete that opens pages needs its email in `allowed_emails` at stub start. The stub seeds the `e2e-acct-*-ui-*` emails.
- The stub ignored `offset`, so `.range()` loops never ended. It now answers `[]` for offset > 0.
- With `reuseExistingServer` the stub keeps state across runs. Specs that delete users call `POST /__e2e/acct-reset {token}`.
- In Playwright, `style` strings join CSS rules with a space. A stray `;` makes the browser drop the next rule.
- The first `/api/account/export` call under `next dev` can take over 60 s to compile. Warm it up before waiting for a download.
- `framenavigated` fires twice per navigation. Count document requests instead.
- The default-state athlete-settings screenshot targets the consent block. The max HR label has its own `1b-max-hr-estimate` shot.
- A full Playwright run rewrites tracked screenshots under `docs/pr-screenshots/` and creates `app/docs/`. Restore with `git checkout --` and `git clean` before committing.
- Run parallel Playwright jobs on separate ports with `E2E_APP_PORT` and `STUB_SUPABASE_PORT`.
- The chromium headless shell path in this sandbox is `/inner_container/opt/playwright/chromium_headless_shell-1232/chrome-headless-shell-linux64/chrome-headless-shell` (see #127).

### 130. e2e stub and service role; deleteUser reads first; explicit columns; Strava token grant

- e2e stub: every service-role request carries the same key (`e2e-service-key`), so per-token state cannot tell which athlete a service-role write is for. Give each test token its own user id from `/auth/v1/user` and read the `user_id` from the body or the `eq` filter. The stub applies only `eq`, `in` and `is.null` filters.
- `auth.admin.deleteUser` (auth-js 2.121) sends `GET /admin/users/:id` before the `DELETE`. "User not found" comes from that GET. A stub or mock must answer both.
- Always list columns in selects. Since 025 a `select('*')` with the cookie client fails on `user_settings`, and an explicit list that includes a column without a grant (for example `weekly_agent_runs.last_error`) fails with 42501.
- `strava_connections` (011) never had its table-level SELECT revoked, so the cookie client can read `access_token_enc` and `refresh_token_enc` of the athlete's own row (encrypted, owner only). Closed by migration 036 (#102): `authenticated` has SELECT only on `user_id, athlete_id, scope, athlete_firstname, athlete_lastname, athlete_username, last_synced_at, created_at, updated_at` and DELETE; `anon` has none. `getConnection` (cookie client) must not select `expires_at` or token columns.
- `Database` in `types/database.ts` has no `strava_connections`, `recipes`, `recipe_*` or `user_nutrition_preferences`. Code reading them uses the untyped client, so the column lists are the contract.

### 129. Athlete metrics (035): server-only writes, two meanings of weight, fakes must project columns

- `athlete_metrics` and `health_consents` writes are service role only. `POST /api/athlete/metrics` checks bounds, then consent, then the 10% deviation (`lib/athlete/validate.ts`) before it writes; the browser can only read and delete own rows. The service role always uses the session user id. A trigger rejects any metric except weight without an active `health_data` consent.
- "Weight" is both `profiles.weight_kg` (used by plan generation and nutrition) and the `athlete_metrics` metric `weight_kg` (history). The metrics API updates `profiles.weight_kg` when the written date is the latest weight date and reports `profileSync: synced|skipped|failed`. Any new API taking a weight must say which one it means. `DELETE /api/privacy/delete` uses `scope: 'metric' | 'profile' | 'all'` for that reason.
- The SQL bounds of `athlete_metrics_bounds` must equal `METRIC_BOUNDS` in `validate.ts`; `metrics-migration.test.ts` fails otherwise. Values are rounded to 2 decimals before the bounds check because the column is `numeric(6,2)`.
- In-memory Supabase fakes in tests must apply `.select(cols)`. A fake that returns whole rows hides a route that leaks columns (found while writing the health export).

### 128. Plan e2e fixtures depend on the weekday: a test that runs the day Sync or changes state needs its own token

- Symptom: `calendar-completed.spec.ts` failed every Wednesday (UTC) and passed the other days. The relink test got `linked: 2` instead of 1, and the delete test lost its run card depending on test order. Every CI retry failed too.
- Cause: `planFixtures` / `planActivities` (`e2e/support/fixtures.mjs`) place sessions and activities at fixed weekday offsets from Monday, while the Sync tests add theirs on today. On Wednesday the generic tempo session and unlinked run (offset 2) are also today, so Sync matched two runs. The stub keeps deletes, links and revealed activities per token for the whole run, so a test that shared `e2e-plan-<project>` changed what the next test saw, and a retry started from the changed state.
- Fix: tokens starting `e2e-plan-relink-` or `e2e-plan-sync-` get `clearToday` (no generic fixture on today). Tests that delete, Sync or reveal use their own token with the retry and repeat index (`fresh()` in the spec). Check a fixture change on all seven weekdays: call `planFixtures(new Date(Date.UTC(2026, 11, 28 + i, 19)))` for i = 0 to 6.

### 127. Admin portal (`/admin`): who gets in, where each setting lives, how to test it

- Access: `ADMIN_EMAILS` (server only, unset = nobody). `lib/admin/guard.ts`: `requireAdmin()` for `/api/admin/*` (401 signed out, 404 for a non-admin so the portal looks absent) and `requireAdminPage()` (`notFound()`). The email always comes from `supabase.auth.getUser()`.
- Where things live, all service role only (RLS on, no grants to anon / authenticated): `global_ai_keys` (031, encrypted with `encrypt_api_key`, 30 s snapshot in `lib/ai/system-keys.ts`; order is athlete key, portal key, `*_API_KEY` env), `feature_access` (031, #116), `allowed_emails` (032, #122), `app_settings` + `ai_user_limits` + `ai_usage` (033, #123 and #124). Account actions (#125) and health (#126) have no table of their own.
- Every admin write logs `[admin] ...` with the admin email and ids, never a key or a request body. `lib/admin/errors.ts` `adminDbError` maps a missing table (42P01 / PGRST205) to `api.adminMigrationMissing`.
- UI: server page `(app)/admin/page.tsx` loads the data, client components in `components/admin/` call the API and keep their own state; the sidebar shows the link to admins only and Settings carries it on mobile.
- e2e: the stub keeps the admin tables in memory and shared by every token, and the three viewport projects run in parallel. A spec must use its own athlete or provider per project (`athlete-<project>@`, `keyed-<project>@`), or write from the desktop project only (global limit, default models), and put back what it changed.
- Running Playwright in a sandbox without a downloadable browser: point `PW_CHROMIUM_PATH` at a `chrome-headless-shell` binary. The full `chrome` build of the same install aborts on crashpad (`--database is required`).

### 126. Admin health section: read-only, each block fails on its own

- `lib/admin/health.ts` reads `weekly_agent_runs` (updated in the last 14 days, 1000 rows max) and `strava_webhook_events` (received in the last 7 days, 1000 rows max, through an untyped client like `integrations/strava/webhook.ts`) with the service role and summarizes in pure functions (`summarizeWeekly`, `summarizeStrava`). A query error shows "Could not load this section" for that block only, so a missing table never breaks `/admin`.
- Counts are capped by the 1000-row limit: on a very busy install the totals are "at least". Failed runs list the athlete email (`auth.admin.getUserById`, at most 10) and `last_error` cut to 200 characters on one line. A webhook event counts as an error only while it is still pending (a processed row that kept an old `last_error` is not reported).
- It shows what the tick and the webhook did, it does not run or retry anything. Retrying stays with the hourly GitHub tick (#115) and the next webhook call.

### 125. Disabling an athlete = GoTrue ban, enforced in the proxy on every request

- `POST /api/admin/athletes {userId, action: disable|enable|reset_ai}` (admin only). `disable` calls `auth.admin.updateUserById(id, {ban_duration: '876000h'})`, `enable` uses `'none'`. Nothing is deleted. An email in `ADMIN_EMAILS` cannot be disabled (409), which also stops an admin from disabling themselves. `reset_ai` clears `ai_api_key_enc`, provider, model and the role columns, same as Settings > Remove key.
- GoTrue refuses sign-in and token refresh for a banned user, but an access token already issued stays valid until it expires. So `lib/supabase/middleware.ts` also checks `user.banned_until` on every request: API routes answer 403 `Account disabled`, pages sign out and redirect to `/login?error=account_disabled` (the login page itself is left alone to avoid a redirect loop). Covered by `middleware.test.ts`. NOT verified against a real GoTrue that `GET /auth/v1/user` returns `banned_until` for a banned user; if it does not, the ban still takes effect at the next token refresh (about one hour).
- e2e stub: `PUT /auth/v1/admin/users/:id` remembers bans, `keyed-<project>@` athletes start with an own key that a service-role PATCH on `user_settings` clears.

### 124. Admin default models: applied in `resolveUserAISettings`, settings screens opt out

- Stored in `app_settings` key `ai_default_models` (`{[provider]: {default?, coach?, analyst?, nutrition?, meal?, habits?}}`, migration 033 table), 30 s per-instance snapshot (`lib/ai/default-models.ts`, `primeDefaultModels`), sanitized on read (unknown providers, keys and invalid ids are dropped so bad data never breaks a call).
- Rule (`applyAdminDefaults` in `models.ts`, pure): only when `user_settings.ai_model_chosen` is false (migration 034, default false). The app records the athlete's choice: `PUT /api/settings/ai` always sets it (even when the saved model is the built-in default, which is the point), `PUT /api/settings/ai/models` sets it when a role field has a model (a blank field is not a choice), `DELETE /api/settings/ai` and the admin `reset_ai` clear it. Migration 034 backfills true for athletes with a non-default model, an own key or a role override. When the column is missing the old guess is used (`ai_model` equals the built-in default means not chosen), and every write retries without the column on 42703 / PGRST204 so saving settings never breaks before 034 is applied. Then `default` replaces `ai_model` and each empty role column takes the role default. Per-role overrides of the athlete always win.
- `resolveUserAISettings(userId, { applyAdminDefaults: false })` returns what the athlete saved. The settings page and `api/settings/ai*` use it, otherwise saving Settings would copy the admin default into the athlete's row and stop following later changes. Every AI caller keeps the default (`true`).
- Not checked: the meal role needs an image-capable model, the portal does not verify that (same as the athlete form); a wrong id fails at call time with `api.nutritionNoVision`.

### 123. AI usage limits: one claim per user-facing AI request, only on the global key, fail open

- Migration `033_ai_usage_limits.sql` (applied MANUALLY): `app_settings` (key/value, global cap under key `ai_daily_cap` as `{cap}`), `ai_user_limits` (per athlete, 0 blocks AI), `ai_usage` (per athlete and UTC day) and `claim_ai_call(user, cap, day)`, an atomic single-statement upsert that increments only while `calls < cap`. All service role only.
- `lib/ai/usage-limit.ts` `enforceAiLimit(userId)` is called right after the 401 check in `ai/chat`, `activities/[id]/insight` (POST), `plan/generate`, `plan/replan` and `ai/voice/transcribe`; it answers 429 `api.aiLimitReached`. A new AI route that spends the global key should call it too. Athletes with `user_settings.ai_api_key_enc` are never counted. Not counted on purpose: nutrition analysis (own cap), `weekly-habits` cron, memory backfill, notes (embedding only).
- FAIL OPEN: a missing table or function (033 not applied) or any database error lets the request through and logs `[ai/usage-limit]`. A cost cap must not take the app down. The global value is cached 30 s per instance (`invalidateGlobalCap` after a portal write), the per-athlete value is read on each call.
- e2e: the stub's `claim_ai_call` always answers true, so the 429 path is unit-tested only (`usage-limit.test.ts`). The global limit is one shared value in the stub, so `admin-ai-limits.spec.ts` edits it from the desktop project only.

### 128. AI provider failures get a plain message, and the portal shows when the limit is not enforced

- The usage limit fails open (#123), so the AI provider's own quota, credit and rate limits are the last guard. `lib/ai/provider-errors.ts` `classifyProviderError` maps an error (AI SDK `statusCode`/`responseBody`, its `cause` and retry `lastError`, network codes) to `auth | quota | rate_limit | model | unavailable | unknown`; `providerErrorResponse` answers 429 for a rate limit and 502 for the rest with a translated `api.aiProvider*` message and `code: provider_<kind>`. Quota wins over rate limit when a 429 body says the quota is gone. It logs only kind and status, never the body (it can echo a key or the prompt).
- Wired in `ai/chat` (also a mid-stream failure: the explanation is appended to the stream but not stored as an assistant message), `activities/[id]/insight`, `plan/generate` (`PlanGenerationError` now carries `cause`; GENERATION_FAILED with a recognised provider cause uses the provider message, otherwise the old body) and `ai/voice/transcribe`. A missing key answers 503 `api.aiNotConfigured` / `api.aiNoOpenAiKey` instead of a 500. Not wired: `plan/replan` (it falls back to the deterministic proposal on any AI failure, by design) and the weekly cron.
- Portal: `limitsStatus()` (`lib/admin/data.ts`) probes `app_settings` and `claim_ai_call` (cap 0, writes nothing) and the AI limits section shows "Limit check is working" or, in red, why requests are currently not limited (migration 033 missing or database error). A 401/403 from the provider must never be returned as the HTTP status: the client treats it as an expired session.

### 122. Login allow-list = the `allowed_emails` table only, cached 30 s, admins always in

- `lib/auth/allow-list.ts` is async (`isEmailAllowed`, `allowListEnabled`) and queries `allowed_emails` (migration 032) through a 30 s per-instance snapshot, because the proxy runs it on every page request. There is NO env variable: `ALLOWED_EMAILS` is no longer read anywhere. An EMPTY table means the list is OFF (everyone with a Google login), so the emails must be copied into the table before a deploy of this version (SQL in the migration header), otherwise sign-in is open. `ADMIN_EMAILS` can always sign in, so an admin cannot lock themselves out from the portal.
- Failure modes: table missing (42P01 / PGRST205) means the list is off, as before the table existed. Any other read error keeps the last snapshot for 5 minutes, and with none denies everyone except admins (fail closed).
- Writes go through `PUT /api/admin/allowed-emails`, which calls `invalidateAllowList()`.
- e2e: the stub seeds `allowed_emails` with the three fixture emails so the portal test can add and remove emails while other tests run in parallel without signing anyone out. The "list is open" note is covered by unit tests only.

### 121. Activity saved before the session sport was edited: re-match on edit and on day Sync

- Symptom: a run was synced while the planned session was football; the athlete then changed the session to a run. The plan showed the completed run card AND the session still "Planned".
- Cause: `linkActivityToPlannedSession` only ran when an activity was first saved (`insert-normalized.ts`, `insert-manual.ts`), and the Strava import skips activities it already has, so neither the sport edit nor Sync ever re-linked.
- Fix: `relinkDayActivities` (`lib/plan/link-activity.ts`) links the athlete-local day's activities that no session links to. `syncPlanDay` calls it on every Sync (also when Strava is not connected; response has `linked`), and `editSession` calls it after a sport change on a session dated today (response has `completed`; the PATCH route now passes the athlete tz). Pressing Sync on the affected day repairs existing data, no migration or manual SQL. Only today and past days have a Sync button; the edit path covers today.
- e2e: stub token `e2e-plan-relink-*` adds a planned run and an unlinked run today (`calendar-completed.spec.ts`); the stub now honours `started_at` gte/lte on plan activities. Screenshots: `docs/pr-screenshots/plan-rematch-after-edit/`.

### 120. Playback e2e: a slow runner drops the trail, drive the frames with `page.clock`

- Symptom (CI, desktop-1280x800, also on origin/main): `activity-map-fullscreen.spec.ts` "playback survives the toggle" fails on `svg-playback-trail` not found in the dialog. The dot is there and the clock advances.
- Cause: the frame budget (`createFrameBudget` in `components/map/playback-state.ts`) turns the trail off for the rest of the playback once the median of 30 frames is over 50 ms. Opening full screen at 1280x800 with 2 workers and `next dev` on the runner gets there. Reproduced locally on 2 CPUs (`taskset -c 0-1`, 2 workers): main 2/8, the deps bump 1/8.
- Fix: the test calls `page.clock.install()` before `goto`, `pauseAt` after load, and `runFor` to play, so frames are 16 ms everywhere. Any new test that asserts the trail while playing must do the same.

### 119. HTTP security headers live in `lib/security-headers.ts`, no script-src CSP yet

- `next.config.ts` `headers()` sends them on `/(.*)`; `poweredByHeader: false` drops `X-Powered-By`. Values: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, HSTS `max-age=63072000; includeSubDomains` (ignored on http, so local compose is unaffected), `Permissions-Policy` with geolocation, camera and microphone for `(self)` (route suggester, meal photo, voice recorder) and payment, usb off.
- The CSP only has `frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`. Do NOT add script-src, style-src, connect-src or img-src without nonces: `layout.tsx` has an inline theme init script, and maplibre tiles and Supabase origins would be blocked. A full CSP is a follow-up and needs a browser check.
- If a new feature needs another browser capability (e.g. a new `getUserMedia` use), update the Permissions-Policy there. Test: `lib/security-headers.test.ts`.

### 121. Activity title and description: migration 030 applies MANUALLY BEFORE deploy, notes are the description

- Migration `030_activity_title.sql` adds nullable `activities.title` (1 to 120 chars, CHECK). Apply it first (`docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/030_activity_title.sql`, or `migrate.yml`; probe row in `check_baselined.sql`). Unlike the AI role columns there is NO fallback: the list, detail and manual-entry code select and write `title`, so deploying the app first breaks the activities list.
- Header (`activity-detail.tsx`) is `title`, else the sport label; `notes` is shown as the description paragraph below. Old rows have no title and keep working. The sport label moves to the date line when a title is set. The list shows the same heading and a truncated notes line.
- `PATCH /api/activities/[id]` (`lib/activities/edit-activity.ts`, strict zod, nothing clamped, absent key stays, null or blank clears): title, notes, sport_type, started_at, rpe for every activity; duration_s, distance_m, avg_hr_bpm, max_hr_bpm, calories_kcal only for `source = 'manual'` (400 otherwise). Changing duration or distance recomputes `avg_pace_s_per_km`. The form sends only changed fields and reads/writes date and time in the athlete's time zone (`formatLocalDateTime`, `normalizeStartedAt`).
- Creation: the draft schema, `parsedDraftSchema`, the parse prompt and the `addActivity` chat tool take a short `title` (60 chars asked, 120 allowed) separate from `notes`. `parsedDraftSchema` requires the key like the others.
- e2e: stub tokens `e2e-edit-*` serve `editActivities()` and remember PATCHed columns. Shots: `docs/pr-screenshots/activity-edit/`. Playwright writes them under `app/docs/`: move them to the root `docs/`.

### 118. Manual edit of a planned session: title lives in `session_type`, no migration, same guard as move

- `PATCH /api/plan/sessions/[id]` (`lib/plan/edit-session.ts`) changes `sportType` (run, football, gym, cycle, other), `title` and `description` of one UPCOMING session (pending or moved, not completed; the shared `isEditableUpcoming` / `applyEditableUpcoming` guard, re-checked in the UPDATE). Past, completed and skipped sessions answer 409, unknown or foreign ids 404, an invalid body 400 (nothing is clamped: a title over 60 or a description over 500 characters is refused, same limits as the coach's `adjustUpcomingSessions`).
- There is no `title` column: the title is `session_type`, which the card already shows as its heading and falls back to the sport name when empty. The plan logic reads that column (`isHardSession` matches words such as tempo or intervals, nutrition day type, the habits agent), so a custom title can change how a session is classified; `target_hr_zone` still counts.
- A key that is absent stays as it is; null or blank clears a title or description. Date, status, targets and `ai_notes` are never touched, and changing the sport does not change the distance or duration target.
- UI (`session-card.tsx`): Edit next to Move. The title field starts with the localized label the card shows, so the form sends only fields that changed. Sending the untouched label would overwrite a stored key such as `tempo` with the text "Tempo" (or the French label).
- Targets (edit-session-targets PR): the same PATCH takes `targetDistanceM` (1 to 250000 m), `targetDurationS` (1 to 86400 s) and `targetHrZone` (1 to 5), whole numbers, null removes one, nothing clamped. The server stores what it gets; keeping distance and time at the same pace is only the form's job (`components/plan/session-edit-form.tsx`, pure maths in `lib/plan/session-targets.ts`). "Keep the same pace" (on by default) anchors the pace the session had when the form opened, or the pace of the two fields once both are filled; distance is rounded to 10 m, time to 1 s. Km accept a decimal comma. The form compares the typed text with the initial text, so "14.23" never rewrites a stored 14234 m.
- Gotcha: no `maxLength` on the h/min/s fields. With two digits already in a field, Chromium (desktop `fill`, and a paste over a selection) cut the new text to nothing and emptied the field. `parseHms` refuses more than 2 digits instead.
- After Save the card waits for `router.refresh()`; reopening the form before it lands shows the old values (unchanged fields are not sent, so nothing is overwritten). e2e waits for the refreshed card text before reopening.
- e2e: the stub (`e2e/support/stub-supabase.mjs`) remembers PATCHed columns per token and row; the spec token includes the full test path because en and fr tests share one stub state otherwise. The calendar shows one week, so the spec pages to the last week where the race day is always upcoming. Screenshots: `docs/pr-screenshots/edit-planned-session/`.

### 117. Recharts charts: no focus box after a tap, tooltip must close on a press outside

- Symptom (Android Chrome): tapping a chart draws a thick rounded box around the plot, and the tooltip stays open when you tap elsewhere on the page.
- Cause: Recharts 3 makes `svg.recharts-surface` focusable (`tabindex=0`, accessibility layer) and Chrome draws its `auto` focus ring on pointer focus. Recharts only closes the tooltip when the pointer leaves the chart, which a tap never does.
- Fix: `globals.css` removes the outline for `:focus:not(:focus-visible)` on `.recharts-wrapper` and `.recharts-surface` and keeps a 2 px `--ring` outline for keyboard focus. `hooks/use-chart-tooltip-dismiss.ts` returns `ref`, `handlers` and `tooltipActive`: put the first two on the element that wraps the chart and pass `tooltipActive` to `<Tooltip active>`. A press outside or Escape hides the tooltip; touching the chart shows it again. Every new Recharts chart must use it. Destructure the hook result (the `react-hooks/refs` lint rule, see #108).
- Test: `e2e/activity-compare.spec.ts` "chart: no focus box after a tap..." (screenshots in `docs/pr-screenshots/activity-compare/`).
- Follow-up (pace-filter PR): the box came back on the activity charts. Recharts 3 also gives its inner layer groups (`g.recharts-zIndex-layer_*`) `tabindex="-1"`; a tap ON the drawn line focuses the nearest focusable ancestor, which is such a group, not the svg. `globals.css` now clears the outline for any `:focus:not(:focus-visible)` inside `.recharts-wrapper` and always for `[tabindex='-1']` there. A test must tap ON the line (point from `path.getPointAtLength` and `getScreenCTM`, see `e2e/activity-pace-filter.spec.ts`) and wait 400 ms; a press on empty plot space focuses the svg and passes even with the old CSS.
- Activity pace chart filter: `MetricsChart` kind `pace` has a "Hide paces slower than" range input under the chart (horizontal on purpose: the chart is 160 px tall and a vertical drag on a phone scrolls the page). Bounds from `paceFilterBounds` (`lib/activities/pace-filter.ts`: 5th percentile to slowest pace, 5 s steps, 2:00 to 30:00 /km, none when the spread is under 5 s); the last stop is "no limit" (default). Slower points become null gaps (`applyPaceLimit`, the limit itself is kept); the playhead dot is hidden when its pace is filtered. Display only: the stored streams and every analysis are unchanged. e2e stub token `e2e-gps-stops-` serves a pace stream with stops.

### 116. Feature toggle per email (routes, nutrition): fail closed, data is kept, one seam per module

- Module access lives in the `feature_access` table (migration 031, lowercase email + feature), edited in the admin portal `/admin` (`ADMIN_EMAILS`, server only; unset = nobody is an admin). The old `FEATURE_*_EMAILS` variables are gone. NO ROW = OFF, also when the table cannot be read. `enabledFeatures`, `isFeatureEnabled` and `requireFeaturePage` are async (one query per call). In unit tests `src/test/features-setup.ts` answers from `TEST_FEATURE_EMAILS`; `lib/features/server.test.ts` calls `vi.unmock`. `lib/features/types.ts` is client-safe (names, booleans); `lib/features/server.ts` (`isFeatureEnabled`, `enabledFeatures`) and `guard.ts` (`requireFeature` for APIs, `requireFeaturePage`) import `server-only`. Client components only get booleans (`EnabledFeatures`) as props.
- Enforcement: every handler in `app/api/routes/**` and `app/api/nutrition/**` calls `requireFeature` right after the 401 check (404 `api.featureUnavailable`, so a disabled module looks absent); pages call `requireFeaturePage` (`notFound()`). New handler under those folders: add the guard, `app/api/feature-gating.test.ts` lists every handler and must get the new one.
- UI: `(app)/layout.tsx` computes the booleans for `Sidebar` and `MobileNav`; settings hides Dietary preferences, the Nutritionist and Meal photo roles and the meal-photo hints (`AIProviderSettings mealAnalysis`, `modelLabel`). The home location editor stays (weekly replan weather uses it).
- AI: `buildCoachTools(..., features)` builds `askNutritionist` / `suggestRoute` only when enabled (`tools/routes.ts` is the only door to `lib/integrations/ors`), `buildCoachSystemPrompt({features})` drops their prompt text. `buildCoachAgent` takes `features` (default none). Callers (chat, insight routes) pass `enabledFeatures(user.email)`. `GET|PUT /api/settings/ai/models` use `rolesForFeatures`: PUT writes only visible roles and refuses a value for a hidden one (404 `role_unavailable`).
- DATA IS NEVER DELETED when a module is revoked: no cleanup job, hidden roles' overrides stay untouched in `user_settings`. Keep it that way.
- Tests: vitest replaces `lib/features/server` for the whole suite with `src/test/features-setup.ts` (`setupFiles` in `vitest.config.ts`): modules are on for the emails in `TEST_FEATURE_EMAILS` (set to `test@example.com` there) and off for everyone else, so route tests use that email and a test that needs another answer stubs `TEST_FEATURE_EMAILS`. `lib/features/server.test.ts` calls `vi.unmock` and tests the real `feature_access` lookup with a fake client. e2e: the stub (`e2e/support/stub-supabase.mjs`) seeds `feature_access` (e2e@ routes and nutrition, routesonly@ routes) and maps tokens `e2e-nofeat-*` and `e2e-routesonly-*` to other emails (`e2e/feature-toggle.spec.ts`, shots in `docs/pr-screenshots/feature-toggle/`). `next build` offline fails on Google Fonts; use `NEXT_FONT_GOOGLE_MOCKED_RESPONSES=<js file>` for measuring. Details and bundle numbers: `docs/shipping-less-client-code.md`.

### 115. Weekly recommendation run: migration 029 applies MANUALLY, hourly GitHub Actions tick, never applies

- Migration `029_weekly_agent_runs.sql` is applied MANUALLY before deploy (probe row in `deploy/gcp/lib/check_baselined.sql`). Without it the cron tick fails on every athlete and `GET /api/plan/replan/recommendation` answers `{run: null}` (no banner). Table `weekly_agent_runs`, one row per athlete and week (`UNIQUE(user_id, week_start)`); RLS lets the athlete SELECT own rows (column grant, `last_error` excluded) and UPDATE `seen_at` only, everything else is service role.
- `POST /api/cron/weekly-habits` (`app/api/cron/weekly-habits/route.ts`) is the only trigger. Auth is `Authorization: Bearer <CRON_SECRET>` (sha256 + `timingSafeEqual`, no cookies). `CRON_SECRET` unset answers 503 and never runs; missing or wrong token 401. Secret Manager `CRON_SECRET` is mounted by `04_deploy_app_cloudrun.sh` when exported and by `deploy.yml` when the variable `CRON_ENABLED=true` (otherwise a CI deploy would drop it). GitHub needs the secret `CRON_SECRET` and the variable `APP_URL`.
- Why GitHub Actions: Cloud Run may be scaled to zero or down for hours, in-app timers do not survive. `.github/workflows/weekly-habits.yml` calls the route hourly, 10:00-22:00 Paris only (`7 8-21 * * *` UTC plus a Paris-hour guard, curl `--retry 3`). The tick is the catch-up and the retry clock because run state is in the database, not in the caller. Docs: `deploy/gcp/CI_DEPLOY.md`, "Weekly recommendation tick".
- If the tick stops running (no runs in the Actions tab, no recommendation banners): GitHub auto-disables scheduled workflows after 60 days without repo activity on public repos, and may delay or drop runs under load. Fix: re-enable the workflow (Actions, "Weekly habits tick", Enable workflow) or push a commit, or use the Cloud Scheduler alternative in `CI_DEPLOY.md`. A missing `APP_URL` variable or `CRON_SECRET` secret now produces a warning annotation and a run summary, not a silent green run.
- Rules in `lib/plan/weekly-run.ts` (pure): a week is due Monday 05:00 in the athlete's time zone (`user_settings.timezone`, else UTC) and stays catchable until the end of Sunday local. A tick on Wednesday creates the run and `previewReplan` plans only the remaining days (#114 discard-done-days). `MAX_ATTEMPTS = 4` (first run plus 3 retries), backoff 15 min, 1 h, 4 h after failed attempts 1, 2, 3, in practice "at least" that long, rounded up to the next hourly tick. After the 4th failure the deterministic fallback preview is stored (`gave_up`, `source: 'fallback'`). No AI configured succeeds at once with the fallback preview.
- Idempotent per athlete and week: `lib/plan/weekly-run-store.ts` claims a row with a compare-and-set UPDATE (same status and attempts), so concurrent ticks run once. A `running` row older than 10 min is a crashed run and is reclaimed, unless it already used all 4 attempts: then it goes to `gave_up` with the fallback preview and the agent is not called again. `getRuns` queries in chunks of 100 ids. At most 20 athletes and 240 s per tick.
- The scheduled run NEVER applies and writes no check-in. It stores a `ReplanPreview`; the Plan page shows "Your weekly recommendation is ready" (`replan-panel.tsx`), Review opens it in the normal preview and apply flow (apply re-validates, #114). The strict proposer is `previewReplan(..., {failOnProposerError: true})`; the interactive route keeps its fallback.
- The service uses the service-role client (no RLS): every query in `weekly-run-store.ts`, `previewReplan` and the agent tools must carry an explicit `user_id` filter.
- Tests: `weekly-run*.test.ts`, `api/cron/weekly-habits/route.test.ts`, `api/plan/replan/recommendation/route.test.ts`; e2e `e2e/weekly-recommendation.spec.ts` (screenshots in `docs/pr-screenshots/weekly-habits-schedule/`).

### 114. Week replan and habits agent: migrations 027 and 028 apply MANUALLY, weather is indicative, replan is preview then apply

- Migrations `027_daily_checkins.sql` and `028_ai_model_habits.sql` are applied MANUALLY before deploy (probe rows in `deploy/gcp/lib/check_baselined.sql`). Without 028, `resolveUserAISettings` drops only the habits override; saving models or switching provider writes `ai_model_habits` and fails until it is applied.
- Fifth AI role `habits` (`lib/ai/agents/habits.ts`, prompt `lib/ai/prompts/habits.ts`, read-only tools `lib/ai/tools/habits.ts` with non-strict schemas per #36). The coach reaches it through the `askHabitsAgent` tool.
- Replan is explicit only (button "Replan this week" in `components/plan/replan-panel.tsx`, never suggested automatically). `POST /api/plan/replan` returns a PREVIEW and changes no session (it only stores the optional mood/energy/soreness as today's `daily_checkins` row; all three or none). `POST /api/plan/replan/apply` re-validates what the browser sends and applies through `adjustUpcomingSessions`; `rest` skips the session with the same guarded update.
- The model only proposes. `lib/plan/replan-rules.ts` enforces: editable upcoming sessions only, moves stay inside the week and the plan, no unavailable weekday, no two hard days back to back, week volume never above the plan, low form caps hard sessions (Tired: 1, Very Fatigued: 0). Without a configured AI (`isAiConfigured`) or on a bad answer, a deterministic fallback (weather moves) is used (`source: 'fallback'`), so there is no 503 AI_NOT_CONFIGURED. No time-of-day is stored or written to `ai_notes`.
- Weather is Open-Meteo, indicative only (labeled so in the UI and prompts), never blocks a replan. The location comes from `getWeatherLocation()` (`lib/weather/location.ts`: home, else last activity start): the single seam to sync with the route plan later.
- Sparse history: `patterns.reliable=false` means the agent and UI say habits are not reliable yet and lean on the existing plan.
- Tests never call a model or the network: the proposer and weather provider are stubs. e2e `e2e/plan-replan.spec.ts` mocks both routes; screenshots in `docs/pr-screenshots/week-replan/`.

### 113. Per-role AI models: four nullable overrides, same provider and key

Settings > "AI models by role" (`components/settings/ai-model-roles.tsx`, `GET|PUT /api/settings/ai/models`) lets the athlete pick a model for Coach, Analyst, Nutritionist and Meal photo analysis. Columns `user_settings.ai_model_coach|analyst|nutrition|meal` (migration 026, nullable, NULL or blank means the default `ai_model`, length 1-100 CHECK).
- Resolution: `modelForRole(settings, role)` in `lib/ai/models.ts` (client-safe) gives `{provider, modelId}`; used by `buildCoachAgent`, `buildAnalystAgent`, `buildNutritionAgent` and `resolveMealModel`. Not per-role (still `ai_model`): plan generation, activity parsing, chat summaries, recipe translations.
- Overrides have no provider or key of their own. `parseRoleModelsInput` checks charset and length, and refuses `vendor/model` ids unless the saved provider is openrouter. `PUT /api/settings/ai` clears all four overrides when the provider changes and `DELETE` clears them (they are ids of the old provider).
- The Meal slot needs an image-capable model (`modelSupportsVision`, else `api.nutritionNoVision`); the UI hint says so and `suggestionsForRole` lists only ids flagged "photos" on OpenRouter.
- No column grants to `authenticated` (025 made grants explicit): the columns are read and written only with the service role. `resolveUserAISettings` retries without them on Postgres 42703/PGRST204, so deploying the app before migration 026 keeps everything working with no overrides; saving overrides then answers `db_schema`.
- Apply 026: the "Apply DB migrations" workflow (`migrate.yml`, `deploy/gcp/migrate.sh`) or `docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/026_ai_model_per_role.sql`. Re-runnable. Never `baseline_through` it (records the file without running it, see 112); `check_baselined` probes it.
- e2e gotcha: Playwright reuses whatever listens on port 3100/54321 (`reuseExistingServer`), possibly another checkout's dev server. Use `E2E_APP_PORT` and `STUB_SUPABASE_PORT` for a private pair. Tests: `e2e/ai-model-roles.spec.ts` (screenshots in `docs/pr-screenshots/ai-model-per-role/`), `models.test.ts`, `settings-validation.test.ts`, `api/settings/ai/models/route.test.ts`, `nutrition/meal-model.test.ts`.

### 112. Migration baselined by mistake: `baseline_through` marks a file applied WITHOUT running it

`migrate.yml` with `baseline_through=025` recorded 024 and 025 in `public.schema_migrations` (`applied_by = 'baseline:<actor>'`) and never executed them, so the database still rejected `ai_provider='openrouter'`. `baseline_through` is for the first run only, and only up to the last file really applied by hand (021/022). After that run it does nothing useful and is dangerous when set too high.
- Diagnose: workflow input `check_baselined=true` (or `deploy/gcp/migrate.sh --check`). It is read-only, probes `deploy/gcp/lib/check_baselined.sql` (add a probe row for each new migration worth verifying) and prints file names and `objects OK/MISSING` only.
- Fix: `unbaseline=024,025` (`migrate.sh --unbaseline 024,025`), dry run first, then a normal run applies them. It only deletes rows with `applied_by LIKE 'baseline:%'`, never really applied rows. Do not un-baseline files applied by hand (001 to 022).
- 024 and 025 are idempotent and each runs in one transaction with its bookkeeping row, so a re-run cannot leave partial state.
- Tests: `bash deploy/gcp/test_migrate.sh` (`resolve_unbaseline`). Docs: `deploy/gcp/CI_DEPLOY.md`, "Database migrations".

### 111. Per-athlete AI key (OpenRouter and others): write-only, encrypted, never sent to another vendor

Settings > AI provider (`components/settings/ai-provider-settings.tsx`, `GET|PUT|DELETE /api/settings/ai`) saves provider, model and an optional API key on `user_settings`. Providers: openai, anthropic, google, mistral, openrouter (migration 025 extends the CHECK).
- The key is write-only. The route encrypts it with the `encrypt_api_key` RPC (service role) and answers only `{provider, model, hasKey, keyHint}` (last 4 characters). Never log the key or body, never select `ai_api_key_enc` in a browser-side or page query: migration 025 revokes table-level SELECT/INSERT/UPDATE from `authenticated`/`anon` and grants back every column except the key, so a `select('*')` with the cookie client now fails. List columns explicitly. Server code reads the key only through `resolveUserAISettings` (admin client).
- Changing provider without entering a new key is refused when a key is saved: `PUT` answers 409 `api.aiKeyRequiredOnSwitch` before any DB write and the saved key stays (a key belongs to its provider and must not go to another vendor). The UI shows `settings.ai.switchWarn` and disables Save; the athlete either enters a key for the new provider or uses Remove key (back to the app default). With no saved key the switch is allowed and the chosen provider's system key is used, including the system `OPENAI_API_KEY` fallback for OpenAI (tested in `provider-openrouter.test.ts`).
- OpenRouter: `resolveModel` uses `createOpenAI({baseURL: 'https://openrouter.ai/api/v1'}).chat(modelId)` (no Responses API). Model ids are free text like `mistralai/mistral-small-2603` (the default; saved `openai/gpt-4o-mini` rows keep working, none are migrated). System fallback is `OPENROUTER_API_KEY`. No image path: `resolveImageModel` falls to system OpenAI/Google keys.
- Embeddings call api.openai.com directly. Callers pass `embeddingUserKey(provider, key)`, which returns the user key only for provider openai, so an OpenRouter, Anthropic, Google or Mistral key never reaches OpenAI (tested). Any new direct fetch with a user key must gate on provider the same way. Known and untouched: Mistral users still go through the OpenAI client in `resolveModel`.
- Open-weight OpenRouter suggestions and per-usage model recommendations (ids, prices and image input checked on 2026-12-20 against the models.dev mirror of OpenRouter's catalogue; tool calling read for the default only; live openrouter.ai prices NOT verified, it was unreachable) are in the README AI provider section; `modelSupportsVision` has a conservative open-weight allowlist (`-vl`, Llama 4, Gemma 3, Mistral Small, Qwen 3.5+, GLM flash/v, Kimi K2.5+, Pixtral).
- `lib/ai/models.ts` holds `DEFAULT_MODELS`/`AVAILABLE_MODELS` and must stay free of server imports (the client component imports it).
- Migration 025 is manual: `docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/025_openrouter_provider.sql`. Deploy the app after it (the PUT route works without it only for the old providers).
- Save errors are distinct and safe. `PUT|DELETE` (DELETE with no settings row is a successful no-op) answer `{error: <localized>, code}`: 400 `invalid_provider|invalid_model|invalid_key|key_rejected`, 404 `settings_row_missing`, 409 `api.aiKeyRequiredOnSwitch`, 500 `encryption_unavailable|encryption_failed|db_migration_missing` (Postgres 23514 whose message names `ai_provider`, migration 025 not applied; other check violations are `db_error`)`|db_permission|db_schema|db_error`. `lib/ai/settings-errors.ts` classifies Postgres/PostgREST codes; the log line is `[settings/ai] <label> {code, pg, message}` (message redacted of the key, never the body). The UI shows the server's `error` text for every status and falls back to `settings.ai.error` only when the body has no error string; `settings.ai.networkError` when fetch throws.
- OpenRouter key check (`lib/ai/verify-openrouter-key.ts`): on PUT with provider openrouter and a new key, `GET https://openrouter.ai/api/v1/auth/key` (5 s timeout, no redirects). 401/403 blocks the save (`key_rejected`); network error, timeout, 429, 5xx are "unavailable": the key is saved and the response has `verified:false` (UI note `settings.ai.savedUnverified`). `verified` is `null` when no check ran. Tests mock `fetch`; openrouter.ai is unreachable from the sandbox.
- Tests: `settings-validation.test.ts`, `provider-openrouter.test.ts`, `api/settings/ai/route.test.ts`, `e2e/ai-provider-settings.spec.ts` (PNGs in `docs/pr-screenshots/openrouter-api-key/`).

### 110. Compare runs: a Compare button on a run opens a deterministic comparison page, no AI call

Run detail has a Compare button (runs only) that opens `components/activities/compare-picker.tsx` (bottom sheet on a phone, dialog on desktop): similar-distance runs first, search by date or name, at most 5 other runs (`MAX_OTHER_RUNS`, the reference is the 6th). It goes to `/activities/compare?ids=<reference>,<b>,...` (shareable; `app/(app)/activities/compare/page.tsx` only checks the ids, 404 when invalid, and the client fetches `GET /api/activities/compare`). Data is built by `lib/activities/compare/{build,load,types}.ts` from the analyst engine; the page reuses `AnalystTableView` (chart, table toggle, fullscreen) for Summary, Splits, Laps and Fastest segment, and `components/activities/compare-curves.tsx` (Recharts) for pace, heart rate, elevation and the gap to the reference.
- Chart data keys are positional (`s0..sN`, gap `gs0..`), never run ids (gotcha 107). Splits and lap tables use `r0..rN`.
- Gap sign: plus is slower, minus faster; the reference is the first run with a track and is 0 everywhere.
- No model is called anywhere: e2e asserts no `/api/ai/` request. Keep it that way.
- The stub Supabase ignores `eq` filters, so e2e cannot test "no Compare button on a ride"; the API routes are mocked in the spec with the real `buildComparison`.
- Tests: `e2e/activity-compare.spec.ts` (en and fr, phones and desktop), `lib/activities/compare/*.test.ts`. Screenshots in `docs/pr-screenshots/activity-compare/`.

### 109. Meal logging: the model names foods and grams, code computes every macro
Behaviour: `lib/nutrition/meal-analysis.ts` asks the user's model (`generateObject`) for `[{name, grams, confidence}]` only, from text or a photo (images need a vision model, `modelSupportsVision`, else `api.nutritionNoVision`). `lib/nutrition/food-composition.ts` matches each name (English or French, exact alias after dropping words like "cooked") in a per-100 g table, optionally falls back to USDA FoodData Central (`USDA_API_KEY`, no key or no confident hit means no result) and computes macros. A food it cannot match has `macros: null`, `matched: false` and is counted in `totals.unmatched`; it is never estimated.
Rules: model output is re-parsed with a schema that drops any `kcal`/`macros` it adds (tested). `POST /api/nutrition/log` ignores client macros and recomputes. Photos are analysed in memory and discarded, `nutrition_logs.photo_url` stays NULL (privacy); a future opt-in must add its own storage bucket. The daily analysis cap is the SQL function `claim_nutrition_analysis` (atomic, migration 024); `logMeal` only auto-saves when the description itself contains an amount (`describesQuantities`: a number next to a unit or a number word plus a word; a bare digit or "un"/"une" does not count) and returns an error for an invalid `date`.
Routes: `POST /api/nutrition/analyze` (JSON `{text}` or multipart `image`, 8 MB, jpeg/png/webp, cap `NUTRITION_ANALYZE_DAILY_CAP` default 30 per user per UTC day in `nutrition_analyses`, attempts count), `POST|GET|DELETE /api/nutrition/log`. Agent tools `logMeal` (saves only when `quantitiesStated` and every food is matched with confidence >= 0.6, else returns a draft) and `getIntakeSoFar`; `service.ts` has `intakeForDay`, `intakeVsTarget`. Photo logging is UI only (the coach prompt redirects to the Nutrition page logger). Migration 024 is applied manually like 022 and was edited in place after v1 (the `meal-photos` bucket was removed); it has not been applied to any database, so no cleanup migration is needed. If it was ever applied from the v1 file, drop the bucket and its storage policy by hand. Apply with `docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/024_*.sql`.
UI: `components/nutrition/meal-logger.tsx` (text box plus two hidden file inputs behind two buttons: `meal-photo-camera` with `capture="environment"` and `meal-photo-gallery` without it, because `capture` makes Android Chrome open only the camera; both accept jpeg/png/webp, the gallery one also heic/heif), `meal-items-editor.tsx`, `intake-progress.tsx`, mounted in `nutrition-view.tsx`. `meal-photo.ts` snapshots the picked file to memory first (gotcha 19), then re-encodes through a canvas to a JPEG of at most 1280 px: this is also the only HEIC path (the server rejects HEIC; a browser that cannot decode it shows `nutrition.log.photoError`). The review list previews macros client side only by scaling the server's macros to the edited grams; renamed or added foods show "calculated when you save" and the server recomputes on confirm. Items with confidence under 0.6 must be confirmed (or their grams edited) before Confirm enables. Tests: `e2e/nutrition-logging.spec.ts` (mock `mockMealLogging` in `e2e/support/mock-api.ts`, installed by default in `mockBrowserApis`), screenshots in `docs/pr-screenshots/nutrition-meal-logging/`.
- Labels (meal-labels PR): the model returns `{name, label, grams, confidence}`. `name` is a short English name (the prompt lists the table's English names, `FOOD_PROMPT_NAMES`, so it reuses them) and is the only thing matched; `label` is display text in the saved language (`getLocale()` in `analyze/route.ts` is passed as `MealInput.locale`; the nutrition agent tool passes its `locale`). The UI shows `label ?? name`; editing the name in the review list drops the label and the typed text (English or French, both match) is what is sent. `POST /api/nutrition/log` accepts an optional `label`, sanitized by `sanitizeLabel` (control and format characters removed, spaces collapsed, 80 chars) and stored in `nutrition_logs.items[].label` (jsonb, no migration); it never affects matching or macros. Old logs without a label show `name`. Do not add a plain "pâté" alias: it normalizes to the same key as "pâtes" (pasta).
- Food table: about 130 foods were added (French household: cordon bleu, saucisse, merguez, nouilles, crêpe, nutella, faux-filet, gratin, charcuterie, cheeses, fruit, vegetables, drinks). Values are rounded typical per 100 g from CIQUAL 2020 and USDA SR Legacy, written from those references without a live cross-check (no network to USDA in the build sandbox); `food-composition.test.ts` checks alias uniqueness and that energy is within 25% of 4P+4C+9F. A food still unknown falls back to USDA only when `USDA_API_KEY` is set. Screenshots: `docs/pr-screenshots/nutrition-meal-labels/`.

### 108. Analyst charts and tables open full screen in landscape, one code path for every device

- Behaviour: a button in each analyst figure (`analyst-table.tsx`) opens a portal overlay (`fixed inset-0 z-[100]`, `role="dialog"`) holding the same chart or table, with the Chart/Table toggle, run chips, Bars/Curves and Brush. `use-analyst-fullscreen.ts` adds progressive enhancement by feature detection, never by user agent: `requestFullscreen()` on the overlay when it exists, then `screen.orientation.lock('landscape')` when it exists, each failure ignored. If the viewport is still portrait on a phone-sized touch screen (`(pointer: coarse) and (max-width: 600px)`) once that attempt has settled (after an accepted lock, once the orientation `change` arrives or 400 ms), `fullscreen-layout.ts` rotates the content 90 degrees by CSS; a phone turned by hand drops the rotation (`matchMedia('(orientation: portrait)')` listener). Close with the button, Escape, or leaving browser full screen (`fullscreenchange`); close unlocks the orientation and exits full screen. Body scroll is locked, focus goes into the overlay and back to the button, Tab is trapped. Full-screen tables scroll both ways with a sticky header row and first column. Texts are `analyst.chart.fullscreen*`.
- Gotcha: iPhone Safari has no Fullscreen API or orientation lock for non-video elements, so on iPhone the CSS rotation is the whole feature; Android Chrome grants both only after a user gesture and may refuse the lock.
- Gotcha: the rotated box must have real swapped layout size (`width: 100dvh; height: 100dvw`, `transform: rotate(90deg)` from the top left corner, `left: 100dvw`). Do not rotate a full-size box: `ResponsiveContainer` measures layout size (not the transform), so it would size the chart as portrait. In the overlay the chart box is `flex-1` with an `absolute inset-0` child so the container always gets a non-zero size. Only one copy of the content is mounted (the inline one is replaced while open); chart state (hidden runs, zoom) restarts when the overlay opens.
- Gotcha: Recharts reads pointer positions from the unrotated page, so tooltips and brush dragging would be offset while the content is rotated. `AnalystChartView` therefore omits the Tooltip and Brush when `rotated` (the zoom range is kept); they stay on in landscape. Sticky table cells use an opaque `--card` background, so they do not take the `rest` row tint. Rotated box uses `dvw/dvh` inside a `fixed inset-0` parent; not verified on a real iOS toolbar.
- Gotcha: the `react-hooks/refs` lint rule rejects reading properties of the hook's return object in render; destructure it.
- Tests: `fullscreen-layout.test.ts`, and analyst-chat e2e (stubbed `requestFullscreen` and a rejected `lock`, portrait and 844x390 viewports, en and fr, orientation change while open, leaving full screen). Screenshots: `docs/pr-screenshots/analyst-fullscreen/`.

### 107. Comparison tables carry a chart; the table stays as fallback and on demand

- Behaviour: segment, lap, reference-lap and course comparison tables get an optional `chart` (`AnalystChart`, `table-block.ts`, built by `chartFor` in `tables.ts`, validated by `asAnalystChart`). `analyst-table.tsx` shows the chart first with a Chart/Table toggle; an invalid or missing chart shows the table only. `analyst-chart.tsx` (Recharts) has one toggle chip per run (`aria-pressed`, at least one stays visible), a Bars/Curves switch (curves by default for lap by lap), and a Brush zoom shown from 4 categories, with "Show all" to reset. The y-axis refits to the zoomed range (`paceDomain` in `chart-math.ts`). Texts are `analyst.chart.*`.
- Gotcha: Recharts data keys must not be run ids or names. A series key `ref` became a React `ref` on `<Bar>` and crashed the chart. Data keys are positional: `s0..sN`.
- Bars are not on a reversed axis: pace is "lower is faster", and a reversed axis makes bars grow from the top and hide the baseline. Bars use a normal axis and grow from the bottom, so a shorter bar is a faster pace; only curves reverse the pace axis so faster is higher.
- Tests: `charts.test.ts` (chart-math and builders) and the analyst-chat e2e.

### 106. A run without recorded laps is computed from its own track, never a reason to refuse a comparison

- Symptom: "compare with Sunday's laps" answered "the 6 December run has no recorded laps, re-import it". Cause: the wording made the analyst call `getRecordedLaps` on Sunday (or name Sunday as `referenceActivityId`, or use `matchBy: "lap_number"`), each of which refused, and the "never substitute" rule (#102) made it stop there.
- Fix (`tools/analyst.ts` `compareRuns by "laps"`): a `referenceActivityId` without laps when exactly one run has laps switches to that run (`analyst.note.refSwapped`); `matchBy: "lap_number"` with a run lacking laps becomes `"gps"` (`analyst.note.lapNumberToGps`). Every run measured without recorded laps gets a footnote "its times are computed from its own GPS track" (`analyst.note.computedLaps`). Results carry `lapsFrom`, `computedFromTrack` and `adjustments`. `getRecordedLaps` on a run without laps adds `forComparison`, pointing to `compareRuns`. Prompts (analyst and coach) say a missing lap list never blocks a comparison and not to call `getRecordedLaps` on that run first.
- Still refused: no run has laps (ask a segment length instead: `fastest_segment` or `getSplitsEvery`), several runs with laps that differ (ask which).

### 105. "Same segments" = the same stretch of road, found by GPS; earlier answers reach the coach as short text with the runs and laps used

- Symptom: "compare those laps with the same segments from Sunday" compared the wrong places, compared all laps instead of the ones just shown, and follow-ups seemed to forget what was asked. Causes: (1) #103 placed laps by distance from each run's start, which is a different road when the runs start in different places; (2) `compareRuns` could not take a lap subset; (3) the chat route cut every earlier message at 8000 characters, mostly table JSON, and nothing carried the run ids to the next question (the analyst never sees the chat).
- `compareRuns by "laps"` now has `matchBy`: `"gps"` (default) uses `locateLaps` (`analyst/course.ts`): for each selected lap of the reference run, the other run must pass within `endpointRadiusM` (25 m) of the lap start point, then of its end point (a closed lap must leave the start first), its own distance in between must be within max(50 m, 10%) of the lap, and both paths must stay within `pathToleranceM` (30 m) of each other, sampled every 25 m, both ways (same road, same direction, no detour). Every pass is returned (a loop course gives one row per pass, "3 (2)"); none is picked. Laps under 100 m are refused; a lap may end up to 10 s past the GPS track. Values live in `COURSE_MATCH`, pinned by `course.test.ts`. `"distance"` is the #103 behaviour (only when the athlete asks), `"lap_number"` is lap 1 vs lap 1 (also the default when every run has laps of the same length and no selection is given).
- Lap subset: `lapNumbers` and/or `fasterThan` / `slowerThan` select reference laps with the same rules as `getRecordedLaps`; positions (km column) always come from ALL laps of the reference run. Refusals (no table): reference without GPS (`reference_has_no_gps`; distance only if the athlete asks), no other run with GPS, no stretch found, unknown lap number, no lap matching, invalid pace or `matchBy`.
- `RunSeries.track` keeps the GPS positions (`series.ts`); tests use `__fixtures__/route.ts` (`routeRun`, straight legs, slowly wandering GPS error: independent per-second jitter inflates the GPS distance far more than a watch does).
- Context: tool results carry `shownLaps` / `comparedLaps`; `contextFromResults` (`analyst/stream.ts`) collects the runs (UUID + date) and laps used, `askRunAnalyst` returns it as `context`, and the chat stream writes it as a hidden ` ```sportai-context ` block (the chat renders nothing for it; read-aloud skips it). The chat route passes assistant history through `compactForModel` (`table-block.ts`) before the 8000-character cut: tables become `[Table shown to the athlete: ...]` (30 rows max), context becomes `[Analysis used: runs ... = activityId ...; laps ... of activityId ...]`. Stored messages keep the raw blocks. The coach prompt says to copy those ids, lap numbers and pace conditions into follow-up questions; the analyst prompt says to use given activityIds without searching again.

### 104. Laps: pace filters in code, lap numbers 1..N at read, only the last lap can be a leftover

- Symptom: "the fastest recorded laps under 5 min/km of today's run" showed 4 laps, two of them at 5:36 and 5:42 /km, and a "Lap 0". Causes: (1) `getRecordedLaps` had no pace filter, so the model asked for `top: 4`; (2) the Strava importer stored Strava's `lap_index`, which can start at 0 (the earlier "no zero-index bug" finding in #101 was wrong: it was only checked on fixtures); (3) the partial-lap rule compared every lap with the median, which would drop real manual laps of different lengths (2.16, 1.72, 2.44, 4.58 km).
- Fix: `getRecordedLaps({ fasterThan, slowerThan })` takes the pace the athlete said ("5:00", "5", per mile when units are imperial), parsed by `parsePaceLimit` (`analyst/laps.ts`; anything else is refused, never guessed) and applied by `inPaceFilter`, inclusive (5:00 kept, 5:01 not), on the pace from recorded time and distance. A pace condition alone makes it a selection of ALL matching laps; if fewer match than `top`, the table says so and adds nothing; none matching returns `no_lap_matches` with no table. Result fields: `paceFilter`, `matchingLaps`, `lapsOutsideFilter`.
- `readStoredLaps` (`analyst/load.ts`) renumbers laps 1..N by start time on every read, so already-stored runs are fixed without re-import; the Strava importer also numbers 1..N in start order. Every tool and table sees the same numbers.
- `splitFullLaps`: only the LAST lap can be a leftover, when it is under half (`PARTIAL_LAP_RATIO` 0.5) the median of the other laps, judged from 3 laps.
- Lap tables show the pace from recorded time / distance (`lapsTable`), the same number the ranking and filter use, not the stored rounded `avgPaceSPerKm` (which some sources lack).

### 103. "Same segments" = the recorded laps of one run applied by distance to the others; coach tools return formatted values, never raw seconds

- Symptom 1: "how was my last run?" said an average pace of 3:25/km; the activity page said 5:25. Cause: `getRecentActivities` passed the raw `avg_pace_s_per_km: 325` (and `duration_s`, UTC `started_at`) to the model, which read 325 as 3:25. Fix (`tools/index.ts`): the tool returns `startedAtLocal`, `distance` (athlete units and language), `duration` (1:17:38) and `avgPace` (5:25 /km) and no raw seconds; `getBestSplits` returns `time` and `pace` the same way. `buildCoachTools` takes `units` (last parameter, from `settings.units`). Rule: any tool result the model will quote must carry formatted values; never hand it a raw number it has to convert.
- Symptom 2: "compare the recorded laps of today's run with the same segments from last Sunday" (no recorded laps) returned 1 km splits. Cause: `by: "laps"` needed laps on every run, so the analyst fell back to `getSplitsEvery(1000)`. Fix: `compareRuns by "laps"` now works when only ONE run has recorded laps (or `referenceActivityId` names it): `referenceSegments` (`analyst/compare.ts`) lays that run's laps back to back by distance (lap 1 = 0 to its distance, lap 2 = the next lap's distance, any lengths), `compareToReferenceLaps` measures the other runs over the same distance ranges on their GPS/pace track (`measureByDistance`), and `referenceCompareTable` shows recorded pace, measured pace and the gap (other minus recorded, plus = slower), plus a total row only for runs that cover every segment.
- Never guessed: several runs with laps that differ in length, or some with laps and some without while more than one has laps, ask which run's laps are the reference (`needsClarification`); no laps at all, a reference with no usable laps, more than 60 laps (`MAX_REFERENCE_SEGMENTS`), other runs with no GPS or pace, or shorter than the first lap, are refused with "nothing was compared". A run that stops before the last segments shows dashes and a "covers only X km" footnote. The measured distance can differ from the reported one: above 1% a footnote says how far the boundaries can shift.
- Table layout on a 390 px phone: header labels use `\n` (two lines, `whitespace-pre` in `analyst-table.tsx`), the Segment column header is just the unit (`km` / `mi`), cell padding is `px-1.5`.

### 102. Comparing runs, and "not certain means ask or say could not": no assumed runs, lengths or readings

- `compareRuns` (analyst tool, `tools/analyst.ts`; pure rules in `analyst/compare.ts`) compares 2 to 6 runs by `fastest_segment` (best window of exactly `lengthM` per run, gap to the fastest, latest run first) or `laps` (recorded laps side by side, lap numbers as the watch gave them, a dash for a lap a run lacks, best lap row). It takes activityIds only (from `searchRuns` / `findRuns`).
- It refuses, with no table and a "nothing was compared" message, instead of guessing: fewer than 2 or more than 6 distinct runs, a non-UUID id, an unknown id (nothing is compared with the rest), an unknown `by`, a missing or out-of-range length (never clamped), fewer than 2 measurable runs, runs without recorded laps, laps of different lengths (the usual lap lengths must be within the `match` margin of `search-margins.ts`; 1 km laps against mile laps are refused, not converted). In a segment comparison, runs that are too short or have no GPS and no pace are listed in the table footnotes with the reason, never dropped silently.
- Same stretch of road across runs: see #105 (`matchBy: "gps"`).
- `needsClarification` (analyst tool): the analyst cannot ask the athlete, so when a request has several readings that change the numbers it calls this and stops. `askAnalystAgent` returns `clarification`, and `askRunAnalyst` then returns `{ ok: false, needsClarification: { question, options } }` with no answer and no tables; the coach prompt says to ask that question and call again with the answer added.
- Prompts (`prompts/analyst.ts` "When you are not certain", `prompts/coach.ts`): never assume; say "Could not find" / "Could not analyse" with the reason; never replace a missing run, length or measure with another one or an estimate. Existing flags that stay: `searchRuns` `approximate` (closest fit, real distance stated), `partialLapsLeftOut`, `tablesDropped`.
- Segment comparison table order is `# / Run (date) / Time / Gap / Pace / HR / Start / Run length`: Time and Gap must stay visible on a 390 px phone, so the run is named by date only and its length is the last column.
- #46 was first merged into its stacked base branch (`fix/analyst-lap-ranking-tables`), not into `main`, so `main` had no `compareRuns` until the merge commit `chore(chat): land the run comparison (#46) on main`. When stacking PRs, retarget to `main` BEFORE merging the lower one, and check `git log origin/main` for the feature afterwards.

### 101. Laps: ranking is done by the tool, markdown tables are styled, one answer shows at most 4 tables

- Symptom: "my fastest recorded segments" listed every lap, the fastest one was missed, and a sizes flood of "fastest N x L m" tables appeared. Cause: `getRecordedLaps` could only list all laps, so the model ranked them in its head; with no length given the analyst called `getBestSegments` for many invented lengths. Lap numbers: see #104 (Strava `lap_index` can start at 0; laps are renumbered 1..N at read).
- `getRecordedLaps({ rankBy: 'fastest' | 'slowest', top })` ranks with `rankLaps` (`analyst/laps.ts`): pace from stored duration / distance, ties keep the earlier lap, a short last lap is left out (see #104 for the rule). The result always carries `fastestLap` / `slowestLap`. The selection is always by pace, but the laps are SHOWN in lap (chronological) order unless the athlete asked for an order by speed (`sortBy: 'pace'`: fastest first for `rankBy: 'fastest'`, slowest first for `'slowest'`); "my 3 fastest laps" is a selection, not an order. `selectLaps` (`analyst/laps.ts`) holds that rule. The first column is `Rank` (position by pace in the whole run, so lap order shows 3, 1, 2) and `Lap` is the watch's lap number; the best lap of the selection is highlighted wherever it is. The result facts (`ranking`) stay in rank order and `shownIn` says which display order was used.
- `askAnalystAgent` keeps at most `MAX_TABLES_PER_ANSWER` (4) tables and reports `tablesDropped`; `askRunAnalyst` tells the coach. Prompts: the analyst never ranks or compares in its head and never guesses lengths; the coach never writes a table (re-ask the analyst to show it again).
- Chat markdown tables (`chat-interface.tsx` `MARKDOWN_COMPONENTS`: table, thead, th, td) are styled like the analyst tables and scroll sideways; GFM alignment is kept. They are a fallback for when a model writes one anyway.
- Lap times are shown in whole seconds (`fmtClock`), candidate list too.

### 100. Run search: describe a run, get one run or a numbered list, never a silent "latest"

- Symptom: "my last marathon" returned the latest run (7 km). Cause: the coach's `getBestSplits(limit=1)` or an analyst tool with no `activityId`/`date` means "latest run", and nothing could find a run by distance, name or time.
- `searchRuns` (analyst tool, `tools/analyst.ts`) takes distance (km), duration (min), a word of the activity name (`activities.notes`, where Strava stores the title), `date` / `dateFrom` / `dateTo`, `timeOfDay` (morning 5-12h, afternoon 12-17h, evening 17-22h, night 22-5h, local) and `startTime` (HH:mm, within 60 min). Rules live in `analyst/search.ts` (`pickRun`, pure, tested in `search.test.ts`), loading in `analyst/load.ts` (newest 400 runs, local dates via `formatLocalDateTime`).
- Margins are fixed tables, not percentages: `analyst/search-margins.ts` (`DISTANCE_BANDS_KM`, `DURATION_BANDS_MIN`, `DISTANCE_EVENTS`). Each band has `match` (the run is what was meant) and `fit` (offered, the athlete confirms). Examples: 10 km matches 9.75 to 10.25 and fits 9.3 to 10.7; marathon matches 41.2 to 43.2 (watches read long on race day) and fits 39.2 to 45.2; 45 min matches 43 to 47 and fits 40 to 50. The same `match` margin decides when two runs are "about the same". To change behaviour edit the tables; `search-margins.test.ts` pins the values on purpose. The tool takes a race name (`event`: 5k, 10k, 15k, 10_miles, half_marathon, marathon, 50k) so the model never types 42.195, and every result carries `searched` (the margins applied). Name, date, time of day and start time are hard filters.
- If the latest fitting run is a match, it is returned. If it only fits loosely and the next fitting run is within the match margin of its size, the latest is returned and flagged `approximate`. Otherwise the athlete gets a numbered list (latest first, max 5) as a table (`candidatesTable`) and must choose. Two runs on one date or at one time of day are always listed. Nothing inside the fit margin: the 3 closest runs are listed, and no run is picked.
- Every tool that takes `date` also lists the candidates when that day has several runs. After the athlete chooses, the coach calls `askRunAnalyst` again with that run's date, start time and distance (the analyst never sees the conversation).
- Prompts (`prompts/coach.ts` "Run analysis", `prompts/analyst.ts`) forbid swapping a described run for the latest one, and `getBestSplits` only reaches the latest runs or one date. If the coach picks wrong again, fix the prompts and tool descriptions first, not `pickRun`.

### 99. Run analyst: a sub-agent the coach calls, with tables that come from tool results, never from model text

- There is one chat agent, the coach. For run measurements it calls the `askRunAnalyst` tool (`tools/analyst-delegate.ts`), which runs the analyst sub-agent (`agents/analyst.ts`, prompt `prompts/analyst.ts`, tools `tools/analyst.ts`) on one self-contained question. Same lazy-build pattern as `askNutritionist`: nothing is built unless the tool is called. The analyst does not see the conversation, and its answer goes back to the coach. There is no agent switch in the UI.
- Tables: each analyst tool returns `{ table }` (built in `lib/ai/analyst/tables.ts`, all values pre-formatted). `askAnalystAgent` collects them, and `askRunAnalyst` returns `{ answer, tables }`. The chat route calls `streamAgentText(agent, msgs, { withTables: true })`, which reads Mastra's `fullStream` (`analyst/stream.ts`) and writes each table in a tool result into the reply as a fenced ` ```sportai-table ` JSON block. The chat renders it with `analyst-table.tsx`. The model never types table numbers, and the block is stored with the message so history re-renders it. The insight route calls `streamAgentText` without `withTables`, so it gets plain text. Format and validation: `lib/ai/analyst/table-block.ts` (shared by client and server, no server imports).
- The coach sees the tables too (they are in the tool result). The coach prompt ("Run analysis") says not to retype them. If the coach starts pasting markdown tables, tighten that section, do not strip the tables from the result.
- Distances: there is no distance stream. `series.ts` builds cumulative distance from GPS (haversine), else from the pace stream, and interpolates time at an exact distance. Rep and window lengths are exact. Rep boundaries in `detectIntervals` come from the speed profile and are good to about 1 s unless `repLengthM` cuts them to the exact length.
- Best N windows (`bestNonOverlapping`) uses dynamic programming. A greedy "fastest first" pick returned fewer windows than fit (a 350 m run gave 2 of 3 possible 100 m windows). Do not go back to greedy.
- Laps: `raw_data.laps` (`LapSplit[]`) is stored at import by the TCX, FIT and Strava importers (Strava: extra `GET /activities/{id}/laps` call per run, runs only). Activities imported before this have none: the analyst says so and re-importing the run stores them. Strava rate limit: 1 extra request per imported run.
- Tool schemas follow the coach rule (#36): every field `.nullable().default(null)`, no `.optional()`, no refinements, clamp in `execute`.
- Tests never call a model: `analyst/analyst.test.ts` (synthetic GPS fixture with known 2 x 4 x 100 m structure), `tools/analyst.test.ts` (fake Supabase), `tools/analyst-delegate.test.ts`, `analyst/tables.test.ts`, `importers/laps.test.ts`. e2e: `e2e/analyst-chat.spec.ts`.
- e2e in this sandbox: full Chromium crashes on `chrome_crashpad_handler: --database is required`. Use the headless shell: `PW_CHROMIUM_PATH=/inner_container/opt/playwright/chromium_headless_shell-1232/chrome-headless-shell-linux64/chrome-headless-shell`. The sandbox font has no arrow glyph, so UI strings use words ("170 to 155"), not "→".

### 98. Map fullscreen overlay: one shared hook, and e2e needs the MapLibre worker copied
Behaviour: the route proposal map (`routes/route-map-frame.tsx`) and the activity map (`activities/activity-playback.tsx`) share `map/use-map-overlay.ts` (open/close, Back via a marked history entry, Escape, Tab trap, focus return, body scroll lock) and `map/overlay-buttons.tsx` (expand, close, fit buttons and the fixed overlay classes). The map container is restyled, never remounted, so the MapLibre instance and playback state survive the toggle; the map component refits on `fullscreen`/`fitSignal` changes. Keep playback state ABOVE the restyled container. The activity overlay moves the OSM attribution under the zoom buttons because the playback panel covers the bottom edge.
Symptom (e2e): with `PW_WEBGL=1` the MapLibre canvas renders tiles but no track or dot, console shows `Worker failed to load`. Cause: Playwright starts `npx next dev` directly, so the `predev` step that copies `public/maplibre-gl-worker.mjs` (#39) never runs in a fresh worktree. Fix: run `node scripts/copy-maplibre-worker.mjs` in `app/` once before the e2e run.
e2e: `e2e/activity-map-fullscreen.spec.ts`. Screenshots in `docs/pr-screenshots/activity-map-fullscreen/`.

### 97. Nutrition: recipe text is translated on demand, e2e never runs the job
Symptom: a French user sees a card in English with "Traduction…", or e2e would call a model.
Cause: a recipe without a `recipe_translations` row for the user's locale is shown in its base language with `translationPending` / `pendingTranslationIds`; `NutritionView` polls `GET /api/nutrition/translations?ids=&locale=` through `components/nutrition/use-recipe-translations.ts` (4 s, 15 tries, no polling when nothing is pending) and swaps title, ingredients and steps in place with `applyTranslation`. The job claims the recipe in `recipe_translation_jobs`, is capped by `NUTRITION_TRANSLATION_DAILY_CAP` and switched off by `NUTRITION_TRANSLATIONS_DISABLED`: `1` also reports nothing as pending (production kill switch), `jobs` skips the model and the claim but still reports pending. Without a provider key the recipe stays pending until the poll gives up.
Fix: `playwright.config.ts` sets `NUTRITION_TRANSLATIONS_DISABLED=jobs` and `mock-api.ts` mocks the polling route; `e2e/nutrition-i18n.spec.ts` overrides it to resolve a pending recipe (`-pending-` tokens hide the French row of the main-meal fixture in `stub-supabase.mjs`). Model calls are always mocked in tests. Units are shown through `displayUnit` (`FR_UNITS`) and quantities with `Intl.NumberFormat`; the macro letters, "Why" colon and 401 messages (`api.unauthorized`) come from the dictionaries. The chat route passes the cookie / Accept-Language locale to `buildCoachAgent` for users without a saved language.

### 96. Nutrition: recipe text lives per language in `recipe_translations`, translated once in the background
Behaviour: `recipes` keeps the canonical text in `recipes.base_locale` (default `en`). Other languages are rows in `recipe_translations` (PK `recipe_id, locale`; title, description, `ingredients` as `[{name, unit}]` aligned by index with `recipes.ingredients`, `steps`, `source` seed/ai/user). Quantities, macros, tags and allergens are never translated: `applyTranslation` (`lib/nutrition/translations.ts`) overlays text only, and ranking, allergen and dislike checks run on the canonical recipe (`recommendForDay` localizes only the picked recipes for cards and uses translated titles only for the text `query`).
Seed: migration `023_recipe_translations.sql` holds the French seed rows (32 recipes), generated from `lib/nutrition/seed-recipes-fr.ts` between `BEGIN/END GENERATED SEED TRANSLATIONS`. Edit the TS, then `UPDATE_SEED_SQL=1 npx vitest run src/lib/nutrition/seed-sql.test.ts`. A new seed recipe needs a French entry (`seed-recipes-fr.test.ts` checks ids, ingredient and step counts and units).
Missing language: pages, `GET /api/nutrition/today`, favorites and `askNutritionist` return the base text with `translationPending` (cards) or a pending id list, and `scheduleRecipeTranslations` (`translations-server.ts`, same pattern as images: `after()`, service-role client, claim in `recipe_translation_jobs` with a partial unique index, stale pending freed after 5 min) translates up to 4 recipes with `generateObject`. Output with a different ingredient or step count is rejected and nothing is stored. `GET /api/nutrition/translations?ids=&locale=` is what the client polls.
Env: `NUTRITION_TRANSLATION_DAILY_CAP` (default 20 attempts per user per UTC day, failures count), `NUTRITION_TRANSLATIONS_DISABLED=1` (nothing is pending then; e2e uses `jobs`, see gotcha 97). No provider key means no call and the recipe stays in its base language. Tests inject `TranslationDeps`; never call a real model.
Chat: the coach passes `settings.language` to `askNutritionist`, so cards come back in that language and the NutritionAgent prompt says "Always reply in <language>". `createRecipe(..., baseLocale)` records the author's language.

### 95. Chat `addActivity` fails for "today at noon": local date-times were rejected, the prompt had no clock
Symptom: asking the coach (fr: "rajoute pour aujourd'hui à midi une heure de football") ends with "technical problem with the date format"; the model retries and even invents another date (30 November when it was 7 December).
Cause: the tool validated `startedAt` with `activityDraftSchema` (`z.string().datetime()`), which only accepts `Z` or an offset. Models emit local wall-clock time (`2026-12-07T12:00`, with or without seconds, or with a space), so every call returned a schema error. The prompt (`prompts/coach.ts`) only gave `Today: YYYY-MM-DD`, no time, weekday or zone, and the tool received only the cookie zone.
Fix: `lib/activities/started-at.ts` (`normalizeStartedAt`) reads zone-less strings as wall-clock time in the athlete zone (DST-safe, via `tzOffsetMs` in `plan/dates.ts`) and keeps explicit `Z`/offsets; `addActivity` calls it before the schema and returns an error that spells out the expected `YYYY-MM-DDTHH:mm`, plus `startedAtLocal` in the draft for read-back. `buildCoachAgent` resolves the zone once (cookie > settings > UTC) and passes it to the tools and to the prompt, which now states date, weekday, local time and zone. `draft-schema.ts` stays strict (UTC/offset only) for the REST path. Tests: `started-at.test.ts`, `tools/index.test.ts`, `prompts/coach.test.ts`.

### 94. `migrate.yml` fails with IAP "failed to connect to backend": the Supabase VM is off by schedule
Symptom: the migrate workflow (or any IAP SSH) fails with `4003: 'failed to connect to backend'` although the firewall rule and IAM are in place.
Cause: `sportai-supabase` has the resource policy `sportai-daily-schedule`: it stops at 14:00 America/Los_Angeles (23:00 Paris) and starts at 23:00 LA (08:00 Paris). While it is `TERMINATED` the app's database is down too.
Fix: `migrate.sh` now checks the VM status first and fails with "VM ... is TERMINATED, not RUNNING". Run migrations while the VM is up, or start it by hand (`gcloud compute instances start sportai-supabase --zone europe-west1-b`) and stop it again after (the schedule only stops it at the next 23:00 Paris).

### 93. `migrate.yml` fails "unexpected response while checking schema_migrations" on a fresh runner
Symptom: the migrate workflow reaches the VM over IAP, then `deploy/gcp/migrate.sh` stops at its first check, even in a dry run. The same command works from a workstation.
Cause: a fresh runner has no `~/.ssh/google_compute_engine`, so `gcloud compute ssh` runs ssh-keygen and prints "Generating public/private rsa key pair..." on STDOUT. The script captures stdout as the psql answer and sees that text plus `f`. Reproduced locally with `--ssh-key-file` pointing to a new path.
Fix: `migrate.sh` creates the key silently before the first `gcloud compute ssh` call. Any wrapper that captures `gcloud compute ssh` stdout must do the same (or warm up with `</dev/null >/dev/null`).

### 92. Nutrition: user/AI recipes must go through `createRecipe` (allergen tags are required)
Symptom: a recipe with empty `allergens` is recommended to an athlete with that allergy.
Cause: allergen exclusion trusts the tags. There is no recipe-creation UI or agent tool yet; the single enforcement point is `createRecipe` in `lib/nutrition/recipes.ts`, using `resolveAllergens` (`allergens.ts`): omitted tags are derived from ingredient keywords (en/fr, over-tagging on purpose), declared tags are merged with derived ones, and nothing declared plus nothing derived is rejected (pass `[]` to state "none").
Fix: any new creation path (UI, tool) must call `createRecipe`, never insert into `recipes` directly. Skipping: `POST /api/nutrition/skip` writes `recipe_suggestions.action='skipped'`; `recommendForDay` drops today's skipped recipe per slot (earlier-day skips only penalise).

### 91. Nutrition: the `why` line is translated on the client from `whyParts`
Symptom: French users see English "Why this" text, or a card without `whyParts` shows English.
Cause: `whyLine` in `lib/nutrition/cards.ts` stays English for the coach; each card also carries structured `whyParts` and `components/nutrition/why.ts` (`localizeWhy`) builds the sentence from `nutrition.why.*` dictionary keys. Keep both in sync when changing wording.
Fix: add keys to `en.ts` and `fr.ts` together (the type enforces it) and extend `why.test.ts`.

### 90. Nutrition images: generated in the background, one per recipe, never call a provider in tests
Symptom: no image appears, or e2e tries to reach an image provider.
Cause: `scheduleRecipeImages` (`lib/nutrition/images-server.ts`) uses `after()` from the page and `/api/nutrition/today`, so the page never waits. `generateRecipeImage` (`images.ts`) skips recipes with `image_path`, claims the recipe in `recipe_image_generations` (partial unique index, so concurrent requests do not double-generate), enforces the per-user UTC-day cap (`NUTRITION_IMAGE_DAILY_CAP`, default 10, failed attempts count) and writes with the service-role client because global recipes and the private `recipe-images` bucket are not user-writable. `IMAGE_MODELS`/`resolveImageModel` in `lib/ai/provider.ts` pick the user's OpenAI/Google key, else system `OPENAI_API_KEY`, else `GOOGLE_GENERATIVE_AI_API_KEY`, else no image (placeholder stays). The client polls `GET /api/nutrition/image?ids=` and loads `/api/nutrition/image/[id]` (auth-checked stream). Needs migration 022.
Fix: tests inject `ImageDeps` (no provider call); e2e sets `NUTRITION_IMAGES_DISABLED=1` in `playwright.config.ts` and mocks the image routes in `e2e/support/mock-api.ts`. Without migration 022 generation fails and is only logged.

### 89. Nutrition UI: headless-shell has no emoji font, Playwright needs the cached browser
Symptom: screenshots show recipe art as a plain gradient; `npx playwright test` cannot launch Chromium offline.
Cause: the why line is localised since phase 2 (see #91). The sandbox headless shell has no colour emoji font. Chrome for Testing crashes at launch here (crashpad) and the installed `@playwright/test` expects build 1255 while only 1232 is cached.
Fix: for e2e in this sandbox run `PW_CHROMIUM_PATH=/inner_container/opt/playwright/chromium_headless_shell-1232/chrome-headless-shell-linux64/chrome-headless-shell npx playwright test`. The e2e stub serves nutrition data for `e2e-nutrition-` tokens (one long run today, recipes in `e2e/support/fixtures.mjs`); other tokens see a rest day.

### 88. Nutrition: the coach's `askNutritionist` cards are deterministic, the NutritionAgent only adds a note
Symptom: a recipe card has the wrong macros or an allergen, or the coach shows no cards when the model call fails.
Cause: the cards come from `lib/nutrition/service.ts` (`recommendForDay`, allergen/diet hard exclusion, targets from `day-type.ts`) and are validated by `askNutritionistResultSchema` (`lib/nutrition/cards.ts`). The NutritionAgent (`lib/ai/agents/nutrition.ts`) is built lazily through the `runNutritionAgent` callback passed to `buildCoachTools`; its text only fills `note` and a failure leaves `note: null` with the cards intact.
Fix: change ranking or exclusions in `lib/nutrition/`, never in the prompt. Likes are idempotent via select-then-insert (the in-memory fake Supabase has no upsert or `rpc`; `lib/nutrition/__fixtures__.ts` adds an `rpc` stub). API routes live in `app/api/nutrition/{today,like,favorites,preferences}`.

### 87. Nutrition seed recipes: edit the TS, regenerate the SQL block in migration 021
Symptom: `seed-sql.test.ts` fails with a diff in `021_recipes.sql`.
Cause: the global seed recipes live in `app/src/lib/nutrition/seed-recipes.ts`; the INSERT block between the `BEGIN/END GENERATED SEED` markers in `supabase/migrations/021_recipes.sql` is generated from it.
Fix: from `app/`, `UPDATE_SEED_SQL=1 npx vitest run src/lib/nutrition/seed-sql.test.ts`, then commit both files. A new or edited seed recipe also needs its French entry in `seed-recipes-fr.ts` (gotcha 96; regenerate the same way, it updates 023). Apply on a database with `docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/021_recipes.sql` (re-runnable). Like totals across users come from the `recipe_like_counts` RPC because RLS hides other users' likes. Shared nutrition queries live in `lib/ai/data/` (RLS-scoped client only).

### 86. Route suggestions 502 `ORS_UNAVAILABLE` with `upstreamStatus: 410`: `api.openrouteservice.org` was removed, new host has NEW PATHS
Symptom: every `POST /api/routes/suggest` fails at `stage: directions`, `sentinel: ORS_UNAVAILABLE`, `upstreamStatus: 410`; a direct curl to any profile also returns 410. Swapping only the host to `https://api.heigit.org` gives 404.
Cause: the openrouteservice team removed the old host on 2026-11-24. HeiGIT APIs now use `api.heigit.org/<service>/<version>`: directions `/openrouteservice/v2/directions/...`, geocoding `/pelias/v1/search` (was `/geocode/search`), elevation `/openelevationservice/v0`. Same API key and quota (source: ask.openrouteservice.org, "Deprecating api.openrouteservice.org in favour of api.heigit.org").
Fix: `lib/integrations/ors/config.ts` defaults `ORS_BASE_URL=https://api.heigit.org/openrouteservice` (client appends `/v2/directions/...`) and the new `ORS_GEOCODE_BASE_URL=https://api.heigit.org/pelias/v1` (client appends `/search`). Cloud Run sets neither, so redeploy the app. Self-hosted ORS: set `ORS_BASE_URL` to its origin. Geocoding failures return null silently (place-name start falls back to "needs a coordinate"), so check it separately. A 410 from an upstream means gone for good: check the host/URL before retrying.
Trap: setting `ORS_BASE_URL=https://api.heigit.org` (host only) on Cloud Run overrides the code default and yields an nginx HTML 404. `classifyOrsError` used to report that as `ORS_NO_ROUTE` (422, "try another distance"); now any 410, and a 404 with an HTML body, is `ORS_UNAVAILABLE` (502) with cause "check ORS_BASE_URL". Real ORS "no route" answers are JSON and stay `ORS_NO_ROUTE`.

### 85. Agents must not read secrets through the shell either (grep -r leaked .env.prod)
Symptom: while looking up how `DB_ENC_KEY` is wired, `grep -rn ENC_KEY docker` printed two key values from `docker/.env.prod`.
Cause: the security rule and the `block-secret-reads` hook only covered `read_file`; a recursive grep over a directory reads every file in it, including env files, and echoes matches.
Fix: `.kiro/hooks/guard-env-shell.json` runs `.kiro/hooks/scripts/guard-env-shell.js` before shell commands. It blocks commands that name an env file (`.example` templates are fine), key/credential files, and recursive `grep`/`rg`/`ag` that does not exclude env files. Search with `--exclude='.env*'` or target specific files (`docker-compose.yml`, `*.example`, docs). Never `source`/`cat` env files. If a value leaks into a session, treat it as exposed and rotate it.

### 84. Realtime crash loop "Bad key size": `REALTIME_DB_ENC_KEY` must be exactly 16 characters
Symptom: on the Supabase VM the `realtime` container restarts forever (`restartCount` in the hundreds), log `ErlangError {:badarg, {'api_ng.c', 244}, 'Bad key size'}` in `Realtime.Crypto.encrypt!/1` (`:crypto_one_time(:aes_128_ecb, ...)`).
Cause: compose maps `REALTIME_DB_ENC_KEY` to the container's `DB_ENC_KEY`; Realtime uses AES-128-ECB, so the key is 16 bytes. A 64-char `openssl rand -hex 32` value fails. Not the same as `VAULT_ENC_KEY` (Supavisor, 32 chars, see docker/DEPLOY.md).
Fix: set `REALTIME_DB_ENC_KEY` to 16 chars (`openssl rand -hex 8`, or leave unset for the default `supabaserealtime`) in the VM's `docker/.env`, then `sudo docker compose --env-file .env -f docker-compose.yml -f docker-compose.prod.yml up -d --force-recreate realtime` (`restart` does not reload env, #8). `deploy/gcp/03_supabase_up.sh` now aborts if the length is not 16. Realtime is not used by `/api/routes/suggest`, so this crash does not by itself break route proposals (see #83).

### 83. Route suggestion failures: read the structured logs, not the UI
The client collapses every HTTP >= 500 into the generic `error.server` message, so the UI cannot tell
a missing ORS key from a missing table. `POST /api/routes/suggest` logs one JSON line per failure
(`lib/log.ts`, `lib/integrations/ors/log.ts`); Cloud Logging reads `severity` and `jsonPayload`:
```bash
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="sportai-app" AND jsonPayload.event="route_suggest_failed"' --limit 20 --format=json
# key problems (logged once per process):  jsonPayload.event="ors_auth_problem"
```
- `stage`: `resolve_location` (profile/activity lookup), `geocode`, `directions` (ORS round trips),
  `elevation`, `select`, `cache_insert` (insert into `suggested_routes`).
- `sentinel`: `ORS_UNAUTHORIZED` (key unset or ORS 401/403: set `ORS_API_KEY`, check quota),
  `ORS_RATE_LIMITED` (429, see the `[ors-quota]` line), `ORS_TIMEOUT` (8 s per call), `ORS_UNAVAILABLE`
  (ORS 5xx, see `upstreamStatus`/`upstreamBody`), `NO_LOCATION`, `ORS_NO_ROUTE`, `ORS_LOOP_TOO_FAR`.
  `sentinel: null` is an unexpected error: look at `db.code` (`42P01` = migration 014 not applied,
  `42501` = RLS) and `stack`.
- `status` is the HTTP status returned to the client. 5xx logs as `ERROR`, 4xx as `WARNING`.
- Never logged: the ORS key, coordinates, place text, home address. `upstreamBody` is cut to 300 chars
  and `api_key=`/`Authorization` values are masked. Keep it that way when adding fields.

### 82. Route playback (constant speed by distance) and chart sync
Symptom to avoid: a route "prediction" that implies pace, or the whole activity page re-rendering 60 times a second.
Route: a proposal has no time data, so `routes/route-playback.ts` maps a nominal 30 s (speeds 1x/2x/4x) linearly onto the line length and reuses `positionAt`, `trailUpTo`, `usePlayback` (new `speeds` option), `usePlaybackLayer` and `PlaybackSvgOverlay` (shared with the activity SVG fallback). It is always labelled `routePlayback.note` ("Animation of the course, not a prediction"). State lives in `RouteMapFrame`; cumulative distances are computed once per geometry and playback restarts (paused) when the geometry changes. No autoplay, also under reduced motion. The fullscreen overlay shows a compact `PlaybackControls` panel stacked with the fit button at the bottom (safe-area insets); `fitPaddingFor` bottom padding was raised to clear it, and the SVG fallback has matching bottom padding. The controls are inside the dialog, so the focus trap, Escape and Back keep working.
Chart sync (activity page only): the playhead is an external store (`map/chart-playhead.ts`, `createPlayheadStore`) created in `ActivityDetail`. `ActivityPlayback` writes it from the ~10 Hz trail clock (`trailTime`), `MetricsChart` reads it with `useSyncExternalStore`, so only the charts re-render, never the page. Chart data is memoized; `chartPlayhead` snaps the cursor to the nearest datum and takes the value from `valueAtTime`. The X axis is numeric so a ReferenceLine can sit at any time. Test ids: `chart-playhead-value`, class `chart-playhead`.
Follow-ups (not done): elevation profile playhead on `/routes` (`routes/elevation-profile.tsx`), camera follow, downsampling (seam in `map/playback-geo.ts`).
e2e: `e2e/route-playback.spec.ts`, chart sync in `e2e/activity-playback.spec.ts`. Screenshots in `docs/pr-screenshots/route-playback-chart-sync/`.

### 81. Activity playback: real-time marker, throttled trail, dot-only fallback
Symptom to avoid: a 60 fps animation that re-renders the activity page, or a trail that stutters on weak devices.
Clock: `map/use-playback.ts` (`usePlayback`) drives time from `requestAnimationFrame`. Each frame's `dt` is capped at `MAX_FRAME_DT_MS` (250, in `map/playback-state.ts`) so a background tab or long stall does not jump the marker. Activity speeds are adaptive (`adaptiveSpeeds(duration)` in `map/playback-state.ts`): three chips snapped to 1, 2, 5, 10, 20, 30, 60, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000x. The default (middle chip, selected on mount) is rounded UP so the replay takes at most 25 s and always ends in under 30 s for runs up to 6.9 h (`MAX_GUARANTEED_DURATION`); slow and fast target about 60 s and 10 s (nearest value). Collisions and the 1x/2000x clamps shift the neighbours (e.g. 10 min gives 10/30/60x, 3 h gives 200/500/1000x, 6 h gives 300/1000/2000x). Frame dt is capped at 250 ms, so a stall at 1000x skips at most 250 s of activity, each chip shows `~N s`/`~N min` (`replayLength`, keys `playback.approxSeconds/approxMinutes`). Unknown duration falls back to `PLAYBACK_SPEEDS` (1x, 10x, 60x); routes keep their own 1x/2x/4x. The speed is chosen on mount only (the activity page remounts per activity). No autoplay, also under `prefers-reduced-motion`: the user must press play.
Trail: the marker is written every frame, but the progressive trail `setData` is throttled to `TRAIL_INTERVAL_MS` (100 ms, about 10 Hz).
Degradation: if the median interval of the last `FRAME_WINDOW` (30) frames exceeds `MAX_MEDIAN_FRAME_MS` (50 ms, below 20 fps), playback switches to dot-only (no trail updates) until Restart.
State: playback state lives in `ActivityPlayback` (`components/activities/activity-playback.tsx`) and below, never in `ActivityDetail`, so frames do not re-render the page.
MapLibre: a pending `setData` makes `map.isStyleLoaded()` false, so playback updates must NOT wait on it (`map/use-playback-layer.ts` writes straight to the sources). Do not reuse `whenMapReady` for per-frame updates.
No camera follow. Downsampling is not done; if long activities need it, it plugs in inside `map/playback-geo.ts` before `cumulativeDistances`.
e2e: `e2e/activity-playback.spec.ts`. Screenshots in `docs/pr-screenshots/activity-playback/`.

### 80. Maps: MapLibre only, one shared base, SVG track fallback without WebGL2
Behaviour: the activity map (`components/activities/activity-map.tsx`) and the route proposal map (`components/routes/route-map.tsx`) both use the shared base in `components/map/` (`useBaseMap`, `fitMapToBounds`, `whenMapReady` in `base-map.ts`; line layers and arrow image in `track-layers.ts`). Leaflet and react-leaflet are gone. There is NO Leaflet fallback.
WebGL requirement: `maplibre-gl@6.15` creates its context with `canvas.getContext('webgl2')` only and throws `GPUInitializationError` otherwise; there is no WebGL1 fallback. `hasWebGL()` (`map/webgl.ts`) therefore tests `webgl2` only (do not add `'webgl'`).
Fallback: when `hasWebGL()` is false, or `new maplibregl.Map` throws, both maps render `SvgTrackFallback` (`map/svg-track-fallback.tsx`): the track as an SVG polyline scaled to its bounds (`map/svg-projection.ts`, x scaled by cos(mean lat) so the shape is not stretched), start (green) and end (red) markers, no tiles, and the `map.basemapUnavailable` note. Test ids: `svg-track-fallback`, `svg-track-line`, `svg-track-start`, `svg-track-end`, `svg-track-note`. Its `children({ project, unit })` render prop is the hook for a playback dot and progressive trail (lng-first positions).
Coordinates: activity streams are lat-first; `toLngLatLine` (`map/activity-geo.ts`) converts once at the boundary. Everything after that is lng-first. Activity line is orange (#f97316), planned routes stay red.
New maps must use `useBaseMap` (it sets the worker URL from #39) and render `SvgTrackFallback` when `unavailable`.
e2e: `e2e/activity-map.spec.ts`. Headless Chromium has no GPU: run with `PW_WEBGL=1` (adds `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`) so the MapLibre canvas renders; without it the WebGL tests skip and the fallback tests still run. `e2e-gps-` tokens make the stub serve a latlng stream. Screenshots in `docs/pr-screenshots/maplibre-activity-map/`.

### 79. Plan: completed sessions show a completion ring instead of the "Done" badge
Behaviour: a completed planned session shows a circular progress ring with the percentage in the middle (`components/plan/completion-ring.tsx`). Percentage = `completionPercent()` in `components/plan/plan-format.ts`: linked activity distance / `target_distance_m`, else duration / `target_duration_s`, rounded; above 100% the arc stays a full circle and the number keeps counting (110%). Colours (`completionColor`): under 50 amber, 50-89 blue, 90-110 green, above 110 purple. When it cannot be computed (no target, or the linked activity has no distance/duration) the old "Done" badge stays.
Data: linked activities are excluded from `ActivePlan.activities`, so `loadActivePlan` fetches their `distance_m`/`duration_s` separately into `PlanSessionRow.completed_distance_m/completed_duration_s`. The article aria-label status becomes "N% done" / "N % fait".
e2e: `e2e/plan-completion-ring.spec.ts` (fixtures sessions 6-9 and activities 20-22 in `e2e/support/fixtures.mjs`). Screenshots in `docs/pr-screenshots/plan-completion-ring/`.

### 78. Activities list: keyset "Load more" (opaque cursor), sport filter on the server, no migration
Behaviour: `/activities` renders the first 20 rows on the server (`page.tsx` fetches `limit + 1` and passes `initialActivities` + `initialNextCursor`); `components/activities/activities-view.tsx` appends further pages with `GET /api/activities?limit=20&cursor=...[&sport=...]`.
Cursor: `lib/activities/cursor.ts` (`encodeActivityCursor`, `decodeActivityCursor`, `cursorFilter`, `paginateRows`). Opaque base64url JSON `[started_at, id]` of the last row, `started_at` kept exactly as returned by the database. Order is `started_at desc, id desc`; the next page uses `.or('started_at.lt.X,and(started_at.eq.X,id.lt.Y)')`. Plain `started_at.lt.X` alone skipped rows sharing a timestamp (bulk imports). The decoder validates strict timestamp/id shapes because the values are interpolated into a PostgREST `or()` string (filter injection); an invalid cursor is 400. A legacy plain-timestamp cursor is still accepted (started_at only). Other params (`limit` max 100, `sport`, `from`, `to`) are unchanged; no other code called `GET /api/activities`.
Client: switching the sport pill resets list and cursor and refetches from the server (the old client-side filter only saw the first 20 rows); "All" restores the server-rendered page. Only the latest request may update state (request id + `AbortController`), rows are deduped by id, focus moves to the first new row, a polite `role="status"` region announces results, errors go through `friendlyApiError`/`friendlyNetworkError` (never `json.error`). Strings: `act.loadMore`, `act.loadingMore`, `act.retry`, `act.loadFailed`, `act.noMore`, `act.loadedMore(.one)`, `act.listLabel` in both dictionaries.
No migration: the existing `activities_user_started` index on `(user_id, started_at DESC)` (003) serves the filter and order; `id` only breaks ties among the few rows of one timestamp.
e2e: tokens starting `e2e-many-` make the stub serve 45 activities (27 run, 18 cycle, pairs with equal `started_at`) and apply `eq`, `or` keyset, `order` and `limit` (`e2e/activities-load-more.spec.ts`). `PR_SHOTS_DIR=<dir>` redirects that spec's screenshots. Next's route announcer is also `role="alert"`, so filter alerts by text.

### 77. Dashboard goal: `profiles.primary_goal` is the single source of truth, editable inline
Behaviour: the dashboard shows `profiles.primary_goal` with an Edit button (`components/dashboard/goal-editor.tsx`, `PATCH /api/profile/goal`, `lib/profile/goal.ts`; empty input clears it, max 300 chars like `generate-plan.ts`). No goal shows "No goal set" and a "Set a goal" button.
Rules: `persistPlan` (the only plan save path, used by `POST /api/plan/generate` and the coach tool) sets `primary_goal` to the saved plan's goal as its LAST step, after the sessions insert, so a failed generation (model, guardrails, persist) never changes it. A failed goal update is only logged (`update profile goal`), the plan is still returned. The new plan's goal wins over a manual edit. Archiving or deleting plans never touches the goal. No migration (column exists since 002). The goal text is user or AI data and is not translated.
e2e: the stub remembers `profiles.primary_goal` per access token (PATCH); use a unique token per test (`e2e/dashboard-goal.spec.ts`).

### 76. i18n: remaining screens translated; user-visible API errors use `apiError()`
Symptom: after #72 the add-by-voice panel, Strava, routes, nutrition, onboarding and several page titles were still English for French users, and upload/parse/route errors
showed English text from the server.
Cause: those screens and `NextResponse.json({ error })` strings were hardcoded.
Fix: now translated (en/fr, same `useT()`/`getT()` pattern): add-by-voice/text panel, Strava settings and import panel, routes (suggester, summary, elevation profile, map aria,
home-location editor), nutrition, onboarding (page and form), coach "use other chats as memory" toggle and its status messages, `<title>` of routes/nutrition/settings/coach/
onboarding/login (`generateMetadata` + `getT()`), root `description`. Distances use `formatDistance(m, 'metric', locale)` (decimal comma in fr).
API errors: `lib/i18n/api-error.ts` has `apiError(key, status, extra?)` (JSON `{ error: <translated>, ...extra }`) and `apiT(key)`; both read the request locale via `getLocale()` and
fall back to `en` outside a request (unit tests). Keys are `api.*` in both dictionaries. Status codes, codes (`possible_duplicate`, plan `code`) and response shapes are unchanged;
clients no longer display `json.error` as is (see Friendly errors below). Converted: activities parse/POST/upload (including per-file messages), plan generate fallback, routes suggest validation, home-location
validation. e2e: `e2e/i18n-remaining.spec.ts`; the stub treats tokens starting with `e2e-new-` as a user with no profile row (so `/onboarding` renders); `mock-api.ts` now returns
the real `{ route }` shape for `/api/routes/suggest`. Vitest: `lib/i18n/api-error.test.ts`.
Friendly errors (client): server error text that is not an `api.*` message (`Unauthorized`, `Invalid JSON body`, `AI is not configured`, `Chat not found.`, Strava routes, `PlanGenerationError`,
Supabase `error.message`, zod text in the `Invalid activity` `message`) is NEVER shown. `lib/i18n/friendly-error.ts` (pure, tested in `friendly-error.test.ts`): `friendlyApiError(locale, status, serverError?, fallbackKey?)`
keeps the server text only when it equals an `api.*` message of the active language, otherwise maps the HTTP status to `error.*` keys: 401/403 session expired, 404 not found, 429 too many requests,
5xx "something went wrong on our side", 400/422 "check what you entered", other statuses use the feature's own fallback key (else `error.generic`). `friendlyNetworkError(locale)` replaces every caught
exception message (fetch failures, JSON crashes) with `error.network`. Used by: activity insight, uploader (top-level and per-file; a raw importer message becomes `act.upload.fileError`),
add-by-voice, coach chat (stream and delete), kept notes, plan generate form, plan view sync, session card move/delete, home-location editor, route suggester, Strava import panel. New code that shows an
API failure must go through these helpers, never `json.error`/`err.message`. Silent spots left as is: session notes save/delete, voice transcribe (console only), Strava disconnect, timezone sync (no text shown).
e2e: `i18n-remaining.spec.ts` mocks 401/500/429 on `/api/routes/suggest` and checks the French message and the absence of the raw text.
STILL English (known gaps, add keys to BOTH dictionaries when doing them): `/terms` and `/privacy` (login links to them but the pages do not exist yet); the server's own error text for routes
not converted to `apiError` (users no longer see it, only the status based message; the JSON is still English for API clients); the Strava webhook and AI prompts/logs; `public/manifest.json` (static, one language); `onboarding.metaTitle`/`login.metaTitle`
already end with the brand suffix and the root title template adds it again (pre-existing, same in en); AI-written data, stored enums/values and brand names (SportAI, Strava).

### 75. Strava webhook: store first, process inside the request (no work after the response), migration 020 (apply MANUALLY)
Route `api/integrations/strava/webhook` (excluded from the auth proxy matcher in `proxy.ts`), logic in `lib/integrations/strava/webhook.ts`.
GET = subscription handshake (`hub.mode=subscribe` and `hub.verify_token` == `STRAVA_WEBHOOK_VERIFY_TOKEN`, else 403; unset env = 403). POST = event; 400 when malformed,
403 when `STRAVA_WEBHOOK_SUBSCRIPTION_ID` is set and differs; 413 over 16 KB. Strava events are UNSIGNED and the subscription id is only a filter (small integer, and it cannot be
mandatory: it is unknown until the subscription exists, which needs the GET handshake first). Safeguards: events for athletes with no stored connection are not stored; a
deauthorization only deletes the connection after Strava confirms the token is revoked (401 on `/athlete` or refused refresh), otherwise it is ignored (transient errors retry).
Why not "respond 200, then process": Cloud Run only gives CPU while a request is served, so background work after the response can freeze mid-import. Instead the event is
saved in `strava_webhook_events` (unique key owner_id+object_type+object_id+aspect_type+event_time, so Strava retries are no-ops), processed in the request with a ~1.5 s
race (Strava wants a 200 within 2 s), and whatever is unfinished stays `processed_at IS NULL` and is drained at the start of the next webhook call. Rows are claimed
atomically (`claim_until`, 30 s) so concurrent calls do not double-process; a budget cut-off does NOT use an attempt, only real errors do (max 5, then logged and abandoned).
Processed rows older than 7 days are purged on webhook calls. There is no cron, so a pending event waits for the next call. Imports dedup on `external_id`.
Activity create and update both call `importStravaActivities` (known limitation: an update to an already imported activity is skipped, NOT refreshed; no AbortSignal on cut-off imports); delete events and other object types are
ignored. Athlete lookup uses `strava_connections.athlete_id` (nullable, gotcha: connections saved without it never match). Deauthorization (`object_type=athlete`,
`updates.authorized="false"`) calls `deleteConnection`, same as the disconnect route. Subscription: `node app/scripts/strava-webhook.mjs create|view|delete` (see README).
Deploy: `STRAVA_WEBHOOK_VERIFY_TOKEN` via `--set-secrets` (secret must exist), `STRAVA_WEBHOOK_SUBSCRIPTION_ID` as plain env. Not verified against live Strava.

### 74. Voice: Whisper auto-detects (default); Web Speech is opt-in; never `/audio/translations`
Symptom: French speech came out English-looking. Likely cause (not verified with a live recording): the route pinned `language=en`, which makes Whisper write English.
Fix (`lib/voice/whisper.ts`, route `api/ai/voice/transcribe`): no `language` parameter, `response_format=verbose_json`, returns `{text, language}`. The saved language is
sent as a fallback hint and used for ONE retry only when the clip is under 2 s, has fewer than 3 words, or was detected as a language other than en/fr. The text
stays editable in the composer as before. Still `/audio/transcriptions`; translations would force English.
Web Speech API (`hooks/use-speech-recognition.ts`, `lib/voice/engine.ts`): implemented but NOT the default. Reasons: it cannot detect the language (needs `lang` up front,
so it uses the saved language), Chrome/Edge send the audio to a vendor cloud service and need network, Firefox has no support, Safari support is partial. Whisper works on
every browser and detects the language. Opt-in per device in Settings > Voice input (localStorage `voice:engine`), shown only when the browser has the API.
Headless Chromium cannot run the real API: e2e only checks wiring with a fake `SpeechRecognition` (replace BOTH `SpeechRecognition` and `webkitSpeechRecognition`; the
headless browser ships a non-working one). Read-aloud uses `speechLang(locale)` (en-US / fr-FR).

### 73. AI replies follow the saved language, not the spoken or typed one
`replyLanguageInstruction(language)` (`lib/i18n/locales.ts`) is appended to the coach system prompt (chat and activity insight), plan generation (title, goal, session
titles and notes), chat summaries and activity-parse assumptions/notes. It says: always reply in English/French regardless of the language the athlete writes or
speaks, keep tool names, ids and enum values (sport/session types) unchanged. Schema enums stay English. Not verified against a live LLM.

### 72. i18n (en/fr): own dictionaries, no URL prefix, locale = setting > cookie > Accept-Language > en
Library choice: a small own solution (`app/src/lib/i18n/`), not next-intl. The app has no `/fr` URL prefix and only two languages; next-intl would add routing
and middleware for no gain. Typed `dictionaries/en.ts` (source of keys) and `fr.ts` (type `Dictionary` fails tsc on a missing key; `i18n.test.ts` checks key and
`{placeholder}` parity). Server: `getT()`/`getLocale()` (`lib/i18n/server.ts`, cached per request). Client: `useT()`/`useLocale()` via `I18nProvider` in the root layout.
Precedence (`resolveLocale`): `user_settings.language` (signed in) > `lang` cookie > Accept-Language first visit > `en`. Invalid values are skipped. Only `en|fr`.
Setting: `PATCH /api/settings/language` (`setUserLanguage`, validates, updates the existing column, sets the cookie), UI in Settings > Preferences, then `router.refresh()`.
NO migration: `user_settings.language text NOT NULL DEFAULT 'en'` exists since 007. Validation is in code, not a CHECK, so a third language is a code change only.
Existing messages, summaries and plans are NOT migrated or translated; they keep the language they were written in.
Dates: `intlLocale()` (en-GB / fr-FR), `formatDate(..., locale)` and `dayLabel/weekLabel(..., locale)` default to English; pass the locale when a screen is translated.
Translated: navigation (sidebar, mobile nav, header menu), login, settings, coach chat, chat sessions list/bar, kept notes, voice recorder labels, dashboard, plan (view,
session/activity cards, generate form, recap), activities (list, detail, stat labels, chart titles, insight card, session notes, file uploader), page `<title>` for
dashboard/plan/activities/routes/nutrition/settings/coach/onboarding/login, add-by-voice panel, Strava settings and import panel, routes, nutrition, onboarding, home-location editor (see #76). Numbers and dates: `formatDistance(m, 'metric', locale)`, `formatNumber`, `timeAgo(date, tz, locale)`, `dayLabel/weekLabel(..., locale)`,
`targetSummary(s, locale)`, `buildRecapView(recap, locale)`; sport and session type names via `sportLabel/sessionTypeLabel(t, value)` (`lib/i18n/labels.ts`; unknown
free-text values are shown as stored). Stored recap reasons/notes are English strings; known ones are translated by pattern in `recap-format.ts`.
NOT translated (still English): Terms/Privacy (pages do not exist), API error strings not converted to `apiError()` (see #76), plan session `description`/`ai_notes` and plan title/goal and the dashboard goal (user or AI-written data, see #77, they keep
the language they were generated in). Plan weekday names in the AI prompt context stay English (they are data for the model). Add keys to BOTH dictionaries when translating more.
e2e: the stub remembers `user_settings.language` per access token (PATCH); use a unique token per test (`e2e/i18n.spec.ts`).

### 71. Coach retrieval: one embedding per message, per-chat scope, HNSW index (migration 019, apply MANUALLY)
Symptom: a new chat "remembered" other chats, each message paid for two identical embedding calls, and similarity search on the IVFFlat index (lists=100, probes=1, built on an empty table) could miss rows.
Cause: the chat route embedded the user message twice (retrieval and storage) and the RPC searched all of a user's rows.
Fix: the route calls `embedText` once and passes the vector to `retrieveRelevantContext(admin, userId, embedding, {sessionId, recallOtherChats})` and to the stored row.
`coach_sessions.recall_other_chats` (default false, `PATCH /api/ai/chat/sessions/[id]` with `{recallOtherChats: boolean}`) controls scope: off sends `p_session_id`, so the
RPC returns that chat's rows plus rows with no session (mirrored activity notes); on omits it (all rows). Kept notes in `coach_memories` always apply. Threshold 0.3 and limit 5 unchanged.
Migration `019_coach_retrieval.sql` adds the column, replaces the RPC (drops the old 6-arg signature), and swaps IVFFlat for HNSW. It uses `CREATE INDEX CONCURRENTLY`, so apply it
WITHOUT `psql -1` and not inside BEGIN; a failed build leaves an INVALID index to drop and re-run. Apply BEFORE deploying: the RPC call with `p_session_id` fails on the old function.
HNSW filters by user/session after the index scan (ef_search 40); `hnsw.iterative_scan` (pgvector >= 0.8) is documented in the migration but not set.

### 70. Calendar shows unlinked activities as read-only "Completed" cards; per-day Sync; AI matching is a later seam
Symptom: a run done on a day with no planned session (or a different one) never appeared on the plan calendar.
Decision: activities not referenced by any `planned_sessions.completed_activity_id` are loaded by `loadActivePlan` (`activities` field, bucketed by the
athlete-local date, gotcha #51) and drawn as `ActivityCard` (green, "Completed", metrics, link to `/activities/{id}`). No migration, no new column, no
duplicate row: a linked activity is shown only through its session card. `orderDayItems` (`lib/plan/day-items.ts`) puts completed cards BEFORE planned
sessions in a day. Cards are read-only (no move or delete); deleting a planned session leaves the card alone.
Sync: `POST /api/plan/days/[date]/sync` (`lib/plan/sync-day.ts`) imports that local day's Strava activities (duplicates skipped) and returns
`{ date, strava, imported }` (the UI then `router.refresh()`es; streams are fetched, limit 10). Strava problems (not connected, rate limit, expired token) are a `strava` status with HTTP 200, never a failure,
so saved activities still show. 400 for an invalid or future date. The Sync button exists on days up to today only.
Auto-link: the importer already calls `linkActivityToPlannedSession` on insert, so a freshly synced activity may link itself to a matching planned session and show
through that session instead of as a green card. Existing behavior, not changed here. `loadActivePlan` orders activities newest first (limit 1000) so truncation drops the oldest.
AI-matching seam: a later matcher should set `completed_activity_id` and `status = 'completed'` with the conditional update in `lib/plan/link-activity.ts`;
the card disappears on the next load once linked.
e2e: Strava runs server-side, so the browser cannot mock it. `calendar-completed.spec.ts` uses the real not-connected path (stub `strava_connections` is
empty) and `POST /__e2e/reveal-activities` on the stub to make a hidden fixture activity appear (`planActivities` in `fixtures.mjs`).

### 60. Chat sessions: migration 018 must be applied MANUALLY before deploying
Chats are rows in `coach_sessions`; `coaching_messages.session_id` links messages to a chat. Kept summaries live in
`coach_memories`. Migration `supabase/migrations/018_coach_sessions.sql` is NOT auto-run: apply it (idempotent) BEFORE
deploying this code, or the chat routes return errors. UI: `components/chat/{session-bar,session-list,kept-notes}.tsx`.
- Delete asks inline: "Delete and keep summary" (one LLM call writes a `coach_memories` note, then the chat is deleted;
  if summarizing fails nothing is deleted and the user can still "Delete everything"), "Delete everything" (no LLM) or Cancel.
- Deleting is true deletion: messages and their embeddings are removed. Only the kept summary survives, and the user can
  edit or delete it under "Kept notes". Chosen option over keeping raw history: a short summary bounds prompt size and privacy.
- RAG retrieval is scoped to the current chat by default (see #71); kept notes are injected into new chats' prompts.
- e2e: `e2e/chat-sessions.spec.ts` mocks all chat APIs in-spec (stateful); `mockBrowserApis` also mocks sessions/memories.

### 54. Race goal: the race date is always a slot, code owns the race session, limits come from the distance
Symptom: a 10 km plan had marathon-sized long runs, no session on a race that fell on a non-training weekday (e.g. Sunday), and a day-before run.
Cause: the skeleton only knew weekday slots and general caps (110 km/week, 32 km long run), and the model could copy the athlete's history.
Fix: `PlanConstraints.race` (distance picker, target time) and `limits` (overrides) live in `training_plans.constraints` (no migration).
`lib/plan/race-goal.ts` has the per-distance defaults (coaching rules of thumb, not a sourced table; have a coach review them) and clamps overrides
to [0.4, 1.3] x default. `buildSkeleton` adds the goal date to the last week's slots (phase `race`), sizes the taper from `taperDays`, and sets a
per-week `maxLongRunKm`. `repairRaceDay` inserts or corrects the race session (distance and time come from the goal, never the model) and removes
the day before; `repairLongRuns` scales runs above the cap. Free text is never parsed for distances or times. A Monday race tapers one week more
than a Sunday race for the same distance (the rule counts Sundays on or after race date minus `taperDays`).
UI: `components/plan/generate-plan-form.tsx` has the Race distance select, Race date, h/min/sec target time and a collapsible "Adjust limits" section whose
placeholders and ranges come from `resolveLimits` (same table as the server); empty field = use the suggestion, regenerate pre-fills from the stored constraints.
Tune the numbers only in `DISTANCE_PROFILES` (`lib/plan/race-goal.ts`). History is context for the model, never a source of limits. Suggested defaults
(weekly km / long run km / taper days), rules of thumb pending coach review: 5 km 50/14/5, 10 km 55/18/8, half 70/22/12, marathon 100/32/18, ultra 110/40/18, no race 110/32/0.
In e2e, click the visible weekday chip, not the sr-only checkbox (it can sit under the mobile nav after scrolling).

### 53. Debugging the Supabase stack in prod: PostgREST hides 4xx, logs to stderr; Postgres logs only FATAL
- PostgREST at its default log level logs only 5xx. An RLS denial or check violation (4xx) leaves no trace. `PGRST_LOG_LEVEL=info` would
  log every request, so it is NOT enabled; reproduce the failing write in SQL instead (below).
- PostgREST writes to stderr, so `docker logs sportai-rest | grep x` finds nothing. Use `docker logs sportai-rest 2>&1 | grep x`.
- `db` runs with `-c log_min_messages=fatal` (`docker-compose.yml`), so constraint and RLS errors are not in `docker logs sportai-db`.
  Reproduce them with psql; the transaction is rolled back, so nothing is written:
  ```sql
  BEGIN;
  SET LOCAL role authenticated;
  SELECT set_config('request.jwt.claims', '{"sub":"<user-uuid>","role":"authenticated"}', true);
  INSERT INTO public.training_plans (...) VALUES (...);  -- the failing statement; psql prints the exact error
  ROLLBACK;
  ```
- Never paste a stack trace or `docker compose config` output containing `POSTGRES_PASSWORD`/`DATABASE_URL` anywhere. If one leaks, rotate
  it (docker/DEPLOY.md, "Rotating the Postgres password"). Changing `POSTGRES_PASSWORD` in `.env` alone breaks the stack (roles keep the old one).

### 52. Plan save 500 PERSIST_FAILED had no logs; hard guardrail issues now repair or retry
Symptom: `POST /api/plan/generate` 500 `PERSIST_FAILED` with nothing in the logs. Cause: PostgREST only logs 5xx, so a 4xx (RLS, check
constraint, missing column such as `recap`/`constraints` before migrations 016/017) was invisible and `persistPlan` swallowed the error.
Fix: every persist step logs `[plan/persist] <step> failed {code,message,details,hint}` (server only; the client message stays generic).
Separately, a hard issue like "Week of ... has no long run." used to throw at once. Now `repairMissingLongRuns` relabels the week's
longest run, and any remaining hard issue goes to the ONE feedback retry (same as soft); a plan still failing after it is never saved.

### 51. The athlete's time zone is the BROWSER's: `tz` cookie for SSR, `user_settings.timezone` as the synced copy
`components/layout/timezone-sync.tsx` (mounted in `(app)/layout.tsx`) reads `Intl.DateTimeFormat().resolvedOptions().timeZone`, writes the
`tz` cookie (Lax, path /, 1 year) and `PATCH /api/settings/timezone` (validated IANA, no write when unchanged, `lib/plan/set-timezone.ts`),
and calls `router.refresh()` once when the cookie was missing/different, so the first server render used the stored zone and the next the
browser's. Server code NEVER reads the zone ad hoc: use `resolveAthleteTimeZone({cookieTz, settingsTz})` (`lib/plan/timezone.ts`, cookie >
setting > UTC, both validated). Server components read the cookie with `readTzCookie()` (`lib/plan/request-timezone.ts`); route handlers use
`tzFromCookieHeader(request.headers.get('cookie'))` (testable without `next/headers`); `getAthleteToday/getAthleteTimezone(supabase, userId, now, cookieTz)`,
`loadActivePlan(.., now, cookieTz)`, `generateTrainingPlan({timeZone})`, `buildCoachTools(.., admin, timeZone)` and `linkActivityToPlannedSession(.., cookieTz)`
take it as a parameter. Paths with no request (Strava sync) fall back to the stored zone. Trap: `new Date('YYYY-MM-DD')` parses as UTC, so formatting it
in a zone behind UTC shows the PREVIOUS day. Plan dates are plain strings: use `dayLabel`/`weekLabel` (`timeZone: 'UTC'`) or `addDays`/`diffDays`
(UTC math); format timestamps (`started_at`) with the athlete zone (`formatDate(d, fmt, tz)`), never the runtime's (Cloud Run is UTC). New files may need
`docker compose --env-file docker/.env restart app`.

### 50. Plan baseline and prompt come from the training recap, not a flat mean or the 15 km floor
`lib/ai/workflows/training-recap.ts` `computeTrainingRecap(activities, profile, today)` is the ONLY source of the plan's starting
volume, the prompt's history block and the stored snapshot (pure, no clock; `today` is the athlete's local date, activities are
bucketed by local date in the profile timezone). It looks at the last 6 COMPLETE Monday weeks (the current partial week is ignored),
a week qualifies with >= 2 activities, recent 4 weeks weigh 2x the older 2, and a week above 1.5x the median week is capped for the
baseline. Under 3 qualifying weeks it is SPARSE: baseline = min(history, clamp(training days x 3 km, 6, 20)) and the prompt says so.
`MIN_START_KM` in the skeleton is now only a 5 km sanity floor. All tunables are exported constants at the top of the module. Durations
and bpm ranges are filled AFTER guardrails by `plan-recap-targets.ts` (only when pace / max HR are known), so repaired distances and
durations stay consistent. Tests that build a skeleton by hand must pass the SAME baseline the recap yields (12 km for the default
4 training days with no history), otherwise the guardrails see a different skeleton. Not verified against a live LLM.

### 49. `training_plans.recap` needs migration 016 applied BEFORE deploying: `persistPlan` writes it
Symptom (if forgotten): `POST /api/plan/generate` returns PERSIST_FAILED and `GET /api/plan` fails to load ("column recap does not exist").
Cause: `016_training_plan_recap.sql` is applied MANUALLY (#4, #34); CI never runs migrations, and both the plan insert and `loadActivePlan` now
name the column. (The brief assumed 015; 015 is `suggested_routes_retention`, so the recap migration is 016.)
Fix: local `docker exec -i sportai-db psql -U postgres -d postgres < supabase/migrations/016_training_plan_recap.sql` (it also runs
`notify pgrst, 'reload schema'`), prod: same over `gcloud compute ssh` as in #34, then deploy. Old plans have `recap = null` and the UI shows "not available".

### 48. Moved session locked after one move: the guard must accept `modified` (and no completed activity)
Symptom: after one reschedule the Move button vanished, the coach could not adjust it, a same-day activity did not complete it.
Cause: the reschedule sets `status='modified'` but the guard and `link-activity` only accepted `status='pending'`.
Fix: `lib/plan/session-guard.ts` `isEditableUpcoming` / `applyEditableUpcoming` (SQL: `gte scheduled_date`, `in status
[pending, modified]`, `is completed_activity_id null`) is the ONLY definition; reschedule, `adjustUpcomingSessions`, the
Move UI and `link-activity` use it. Completed/skipped/past or already-linked sessions stay locked. Move traces and coach
notes are APPENDED to `ai_notes` (` | `), never overwritten. Moving onto a date that already has a session is allowed.

### 47. Plan rejected for a 14% week (23.0 vs 20.1 km): repair soft volume violations, don't discard the plan
Symptom: `POST /api/plan/generate` 422 "did not meet safety checks" after ~22 s; log `Week of 2027-02-15 (23.0 km) jumps more
than 10% over 20.1 km.` Cause: any guardrail issue rejected the whole plan, though the model only overshot the ramp by a few km.
Fix (`plan-guardrails.ts`, `generate-plan.ts`): `validatePlanDetailed` returns `{hard, soft}`. HARD rejects. SOFT (weekly
cap/ramp) goes through `repairPlan`: forward week-by-week, scales run distances/durations DOWN with one factor per week (floor,
never up, long run stays longest, ratios kept), limited to `MIN_REPAIR_SCALE` (0.6); deeper cuts are left to ONE retry of
`generateObject` with the violation messages appended (total budget `PLAN_TOTAL_BUDGET_MS` 170 s, route `maxDuration` 180;
Cloud Run's default request timeout is 300 s). Repairs are returned as `adjustments`, shown in the plan UI and the coach tool,
and traced in `planned_sessions.ai_notes`. The prompt gives each week `maxRunKm` = min(target x 1.15, previous target x 1.10).
Tests mock `generateObject`; real-LLM behaviour is unverified. `generateObject` still logs `AISDK_DEP_GENERATE_OBJECT` (deprecated).

### 46. Training plan: one shared future-and-editable guard (`isEditableUpcoming`, see #48), skeleton owns the numbers
Plan generation (`lib/ai/workflows/generate-plan.ts`) is context → deterministic skeleton (`plan-skeleton.ts`:
window, Monday weeks, slots from `profiles.training_days`, taper, +10%/wk cap) → ONE `generateObject` → guardrails
(`plan-guardrails.ts`) → archive old active plan → insert plan → insert sessions (on session failure: delete the
new plan AND reactivate the archived one). A guardrail failure writes nothing (422 `INVALID_PLAN`). Any code that
edits planned sessions on the athlete's behalf (manual reschedule route, `adjustUpcomingSessions` tool) MUST use
`lib/plan/session-guard.ts` (`isFutureAndPending` + `applyFutureAndPending` in the UPDATE, "today" from
`user_settings.timezone` via `getAthleteToday`). Do not re-implement the filter. Single active plan is enforced in
code only (no partial unique index yet; open decision). Activity auto-link (`lib/plan/link-activity.ts`) runs
best-effort from BOTH `insertManualActivity` and `insertNormalizedActivity`. Guardrail failures are split HARD
(structure: window, days, rest day, long run, empty: always reject) vs SOFT (weekly volume/ramp: repaired, see #47). Not
verified against a live LLM: if repair + the single feedback retry still reject often, loosen `TARGET_TOLERANCE`.

### 46. Plan constraints + session delete: hard vs soft, and the migration-017 dependency
Constraints: `training_plans.constraints` (migration 017, applied MANUALLY, apply BEFORE deploying: the plan page selects the column).
`lib/plan/constraints.ts`: unavailable weekdays are HARD (removed from the skeleton's training days before the LLM call, so the
existing "sessions only on slot dates" guardrail rejects violations; all days unavailable -> `CONSTRAINTS_INVALID` 400). Free-text notes
are SOFT (prompt block only, max 500 chars, cannot override HARD RULES); there is no way to validate free text deterministically.
The column is only written when constraints are non-empty. Delete: `DELETE /api/plan/sessions/[id]` (`lib/plan/delete-session.ts`)
refuses completed sessions (409), is owner-scoped (404 for other users) and re-checks status in the DELETE statement.
`suggested_routes.planned_session_id` is ON DELETE SET NULL, so a deleted session's routes are kept but become eligible for the
015 prune sweep after the retention window. E2E: the stub serves a plan only for access tokens starting `e2e-plan-` and remembers
deletes per token (parallel projects stay isolated).

### 45. Vitest test fails with an error the code already caught: `beforeEach(() => mock.mockReset())`
Symptom: a test asserting a mocked `generateObject` rejection is handled passes all its expects, then fails with
the mock's own error (`→ boom`). Cause: a function RETURNED from `beforeEach` is run as a teardown hook, and
`mockReset()` returns the mock itself, so Vitest calls the rejecting mock after the test. Fix: block body,
`beforeEach(() => { mock.mockReset() })`.

### 44. Playwright e2e: server-side Supabase needs a real stub; mobile overflow check must not use innerWidth
Symptom/needs: layout bugs (overflow, misplaced fixed bottom nav) only showed on a phone; `page.route` cannot mock
server components' Supabase fetches; `isMobile` emulation made `window.innerWidth` grow with overflowing content,
hiding the bug. Fix: `app/e2e/` runs `next dev` against `e2e/support/stub-supabase.mjs` (fixtures in `fixtures.mjs`,
auth cookie in `auth.ts`), and `expectNoHorizontalOverflow` compares `scrollWidth` to `page.viewportSize()`. Fullpage
screenshots paint the fixed nav mid-image (use the viewport shot for nav). Hide the Next dev badge with
`style: 'nextjs-portal{display:none}'`. If browser download is blocked, set `PW_CHROMIUM_PATH` (a headless-shell binary
works; a symlinked full chrome crashed in crashpad). See README "End-to-end / screenshot tests".
PRs with UI changes include committed screenshots under `docs/pr-screenshots/<feature>/` (viewport shots, small PNGs, embedded in the PR body).

### 43. Island/ferry runaway loops (15 km request → 202 km "loop" to Batam) — avoid_features + wide correction + hard band
Symptom: 'Sentosa, Singapore' flat 15 km returned 'Closest loop found: 202.09 km' crossing the sea.
Cause: ORS foot-walking allows ferries, so a round trip from an island ferries to another country; the old
length correction was clamped to 0.5x..1.5x of the request, so a 13x overshoot could never be corrected, and
the closest-candidate fallback returned it anyway.
Fix: `orsRoundTrip` sends `options.avoid_features: ['ferries','fords','steps']` (valid foot-* values per the ORS
routing-options docs; `highways`/`tollways` are driving-only and would 400). `LENGTH_SCALE_MIN/MAX` = 0.1/3, within
MAX_SEEDS=3. `MIN/MAX_DISTANCE_RATIO` = 0.5/2 in suggest.ts: candidates outside are never returned; if none is
inside, `ORS_LOOP_TOO_FAR` (422 via `orsErrorResponse`, relayed by the chat tool as a structured `error`), nothing saved.
Not verified against the live API (no key in the agent env). `points` left at 4 (docs only say larger = rounder).

### 42. Map console error `AJAXError: Failed to fetch (0): tile.openstreetmap.org/20/...png` — cap zoom at 19
Symptom: MapLibre logs failed tile fetches at zoom 20 (e.g. `/20/522319/378058.png`) when zoomed in on a route.
Cause: the OSM standard tile server serves zoom 0-19 only, and a raster source without `maxzoom` makes MapLibre request z20+ tiles.
Fix: `route-map-style.ts` sets `maxzoom: 19` on the raster source (MapLibre overzooms z19 tiles) and `MAP_MAX_ZOOM = 19` on the map. If errors persist at z<=19, OSM may be rejecting the app under its tile usage policy; the fix is then a tile provider meant for apps (swap the single `OSM_RASTER_STYLE` constant), not a referrer hack.

### 41. Route ascent/descent: ORS `summary.ascent` is a noisy SRTM per-edge sum — use computeElevationGain
Symptom: /routes card showed e.g. 92 m ascent next to a 16 m elevation-chart range (Bordeaux), 55 m vs 9 m (Pessac).
Cause: ORS sums per-edge deltas of ~90 m SRTM elevation (±several m vertical error, smoothing off by
default), so jitter accumulates to 5-25x the real relief. We never computed ascent ourselves.
Fix: `lib/integrations/ors/geo.ts` `smoothElevation` (≈100 m distance-based moving average, ends pinned)
+ `computeElevationGain` (3 m hysteresis). `suggest.ts` uses it for BOTH flat/uphill selection and the
persisted/displayed `ascentM`/`descentM`, and builds the chart profile from the same smoothed series.
ORS summary values are only a fallback when the geometry has no z. Card labels say "(est.)". Never
select or display ORS `summary.ascent` directly; `terrainScore` is just that fallback. Old
`suggested_routes` rows keep their old stored values until backfilled (no migration; optional): from `app/`, run
`NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node --experimental-strip-types scripts/backfill-route-ascent.mjs`
(DRY RUN by default, add `--apply` to write, `--batch=N`). It recomputes via `recomputeAscent` in `geo.ts` and skips rows
without z. Retention: migration `015_suggested_routes_retention.sql` (applied MANUALLY) adds
`prune_suggested_routes(retain_days default 90)`, which deletes unlinked (`planned_session_id IS NULL`) routes older
than N days. Cached rows are never reused as an ORS response cache, so there is no TTL refresh. ORS quota: `quota.ts`
logs `[ors-quota] low|exhausted` from `X-RateLimit-*` headers (`ORS_QUOTA_WARN_PCT`, default 10); see CI_DEPLOY.md.

### 40. Auth redirects dropped the port (http://localhost/login) — build origins with lib/public-origin.ts
Symptom: `curl -D- http://localhost:3000/dashboard` → `307 Location: http://localhost/login?...`;
browser can't reach the app locally.
Cause: `lib/supabase/middleware.ts` cloned `request.nextUrl` (which reports host WITHOUT the port
in the dev container; reproduced with no forwarded headers and with `Host: localhost:3000`) and
only fixed it when x-forwarded-host was present, and then did `url.host = fwd; url.port = ''`,
which also strips a port that is part of the forwarded host.
Fix: one shared helper `resolvePublicOrigin(headers, fallbackUrl)` in `lib/public-origin.ts`:
x-forwarded-host(+proto; default https, http for localhost) → Host header (keeps port) →
NEXT_PUBLIC_APP_URL → request URL. Used by the proxy/middleware, the auth callback and Strava.
Do not re-implement it inline. Note: `next dev` may emit a RELATIVE `Location: /login?...` for
same-origin redirects; that is fine (browser keeps host:port). Turbopack caches a failed
resolve of a NEW file imported while the file did not yet exist: if you see "Can't resolve" for
a file that exists, `docker restart sportai-app` (no volume changes).

### 39. MapLibre v6 route line never renders: worker URL is wrong under the bundler
Symptom: /routes shows the OSM tiles and the result card, but no route line and no fit to the
loop. Raster tiles work because they load on the main thread; GeoJSON sources need the worker.
Cause: `maplibre-gl@6` is ESM-only and derives its worker URL from `import.meta.url`
(`./maplibre-gl-worker.mjs` beside itself, or '' if the URL is not http). Next/Turbopack emits
the library and worker as hashed `/_next/static/media/*.mjs` assets, so the derived URL 404s and
the worker never starts. (Inferred from the library source and build output; not reproduced in a
real browser.)
Fix: `maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs')` in `route-map.tsx`. The file is copied
from `node_modules/maplibre-gl/dist` into `app/public/` by `scripts/copy-maplibre-worker.mjs`
(npm `predev`/`prebuild`; output gitignored). Any new MapLibre map needs the same (use the shared `useBaseMap`, see #80). Also: create
the map once and update the GeoJSON source with `setData`, don't re-create it per route.
Also: the auth proxy must let `.mjs` through. `proxy.ts` matcher AND `isPublicAsset` in
`lib/supabase/middleware.ts` list static extensions; without `mjs` an unauthenticated request for
`/maplibre-gl-worker.mjs` gets a 307 to /login (HTML, not JS). Any new root-level static file type
in `public/` needs adding to both lists. Verify with `curl -sI <host>/maplibre-gl-worker.mjs` → 200.

### 38. New Cloud Run runtime secret: add to RUN_SECRETS in BOTH deploy paths, create it BEFORE merge
Symptom: after adding a feature that reads a new `process.env.<KEY>`, prod loses the key on the
next deploy (feature reports "not configured"), or the new revision fails to start.
Cause: `gcloud run deploy --set-secrets` (and `--set-env-vars`) REPLACE the full set, so a
secret missing from the list is dropped. There are TWO deploy paths with their own list:
`RUN_SECRETS` in `.github/workflows/deploy.yml` AND in `deploy/gcp/04_deploy_app_cloudrun.sh`.
Also, referencing a Secret Manager secret that doesn't exist (or that the runtime SA can't read)
makes the new revision fail to start.
Fix: add `KEY=KEY:latest` to `RUN_SECRETS` in both files (+ `ensure_secret KEY` in script 04),
and create the secret + grant `roles/secretmanager.secretAccessor` to
`<PROJECT_NUMBER>-compute@developer.gserviceaccount.com` BEFORE merging to main (see
`deploy/gcp/CI_DEPLOY.md`). Runtime secrets are not GitHub secrets and not `cloudbuild.yaml`
substitutions (only `NEXT_PUBLIC_*` are build args, #37). Example: `ORS_API_KEY`.
CI also never runs DB migrations (e.g. `014`): apply them manually on the VM (see #34) before or
with the deploy that needs them.

### 37. GitHub Actions → Cloud Run: WIF repo-condition + NEXT_PUBLIC must be Cloud BUILD args
CI deploy lives in `.github/workflows/deploy.yml` (setup/runbook: `deploy/gcp/CI_DEPLOY.md`).
It automates ONLY script 04 (app build+deploy) — never the VM/Supabase/migrations/data.
Three traps worth remembering:
- **WIF attribute-condition is the security boundary, not optional.** The OIDC provider MUST
  have `--attribute-condition="assertion.repository=='pfongkye/sport-ai'"` AND the SA binding
  must be `principalSet://…/attribute.repository/pfongkye/sport-ai`. Without BOTH, any GitHub
  repo in the world can mint a token and impersonate the deploy SA. Also set
  `permissions: id-token: write` on the job or `google-github-actions/auth@v2` can't get the
  OIDC token (symptom: "unable to get the ID token").
- **NEXT_PUBLIC_* in CI must be Cloud BUILD args, same as locally (gotcha #2).** Passing them as
  Cloud Run `--set-env-vars` only is NOT enough — they're baked into the browser bundle at
  build time. The workflow passes them via `gcloud builds submit --substitutions=_NEXT_PUBLIC_*`
  into `deploy/gcp/cloudbuild.yaml`. Building on Cloud Build also sidesteps the Apple-Silicon
  arm64 problem (gotcha #27) for free — the runner is amd64 anyway, but Cloud Build is the
  canonical path.
- **App runtime secrets stay in GCP Secret Manager, NOT GitHub.** Only `GCP_WIF_PROVIDER` +
  `GCP_DEPLOY_SA` go in GitHub (as secrets); `OPENAI_API_KEY`/`SUPABASE_SERVICE_ROLE_KEY`/
  `STRAVA_CLIENT_SECRET` are mounted via `--set-secrets` and must already exist (first manual
  deploy created them). The deploy SA needs `roles/iam.serviceAccountUser` on the RUNTIME SA
  (`<projNum>-compute@developer.gserviceaccount.com`) or `run deploy` fails with
  "does not have permission to act as" the runtime SA.

### 1. Never change `POSTGRES_PASSWORD` on an existing volume
Supabase seeds service-role passwords (`supabase_auth_admin`, `authenticator`,
`supabase_storage_admin`, etc.) from `POSTGRES_PASSWORD` **only on first DB init**.
If the `db-data` volume already exists with a different password, `auth`/`rest`/`storage`/
`realtime` crash-loop with `SQLSTATE 28P01` and Envoy returns "no healthy upstream".

**Fix**: `docker compose --env-file .env down -v` then `up -d`, then re-run migrations and
re-set the encryption key. There is no in-place fix without manually ALTERing each role.

### 2. `NEXT_PUBLIC_*` vars are baked into the browser bundle at build time
- The browser cannot resolve Docker-internal hostnames like `api-gw`.
- `NEXT_PUBLIC_SUPABASE_URL` MUST be host-reachable: `http://localhost:8000` (or Ngrok URL).
- Server-side code uses `SUPABASE_INTERNAL_URL=http://api-gw:8000` (set in compose for the
  `app` service). The split is resolved in `app/src/lib/supabase/config.ts`:
  - `SUPABASE_PUBLIC_URL` → browser
  - `SUPABASE_SERVER_URL` → server (internal URL, falls back to public when not in Docker)
- Changing any `NEXT_PUBLIC_*` requires a dev-server restart, or `--build` for the Docker app.

### 3. The API gateway is Envoy, not Kong
Supabase replaced Kong with Envoy (`envoyproxy/envoy:v1.39.0`). The gateway is the `api-gw`
service (aliased as both `envoy` and `kong` on the network). Config lives in
`docker/volumes/api/envoy/`. Do not reintroduce Kong config files.

### 4. DB init scripts only run on an empty data dir
`docker/volumes/db/*.sql` (roles, jwt, _supabase, realtime, logs, pooler, webhooks) are
mounted into `/docker-entrypoint-initdb.d/` and run ONCE on first init. Editing them after
init has no effect without a volume reset. App migrations in `supabase/migrations/` are
applied manually (see README step 3), never auto-mounted, to avoid ordering issues with
`auth.users` and the `vector` extension.

### 5. Supavisor needs `pooler.exs` mounted
Without `./volumes/pooler/pooler.exs:/etc/pooler/pooler.exs:ro`, Supavisor crashes with
"EVAL expects an expression as argument". Supavisor (pooler, port 6543) is NOT required for
the app or OAuth to function.

### 6. `app.encryption_key` must be set via `supabase_admin`
The `encrypt_api_key`/`decrypt_api_key` pgcrypto functions read a DB-level GUC. Set it with
the `supabase_admin` role over TCP — the `postgres` user gets "permission denied to set
parameter". See README step 4.

### 7. OAuth providers are disabled by default in the auth service
The app UI has Google/Apple/Facebook/Strava buttons, but GoTrue rejects them (HTTP 400,
`"provider is not enabled"`) until you set `GOOGLE_ENABLED=true` + credentials in
`docker/.env` AND uncomment the `GOTRUE_EXTERNAL_GOOGLE_*` lines (all four, including
`REDIRECT_URI`) in the `auth` service, then recreate the container (see gotcha #8).
The Google OAuth client must register `http://localhost:8000/auth/v1/callback` (the GoTrue
gateway callback, NOT the app's `:3000/api/auth/callback`) or Google returns
`redirect_uri_mismatch`.

### 11. Ngrok mobile testing needs TWO tunnels; HMR WebSocket errors are harmless
Symptom: `wss://<ngrok>/_next/hmr ... failed` console errors; login page renders on phone
but sign-in fails.
Causes & fixes:
- **HMR WebSocket errors**: dev-server hot-reload socket that ngrok free tier can't proxy.
  HARMLESS — no functional impact. Eliminate entirely by testing with a production build
  (`npm run build && npm start`) instead of `npm run dev`.
- **Auth/DB fails on phone**: `localhost:8000` on a phone means the phone itself. You must
  tunnel BOTH the app (3000) and Supabase (8000), then set `NEXT_PUBLIC_SUPABASE_URL` +
  the `docker/.env` URLs to the public tunnel URLs. Config: `docker/ngrok.yml`
  (`ngrok start --all --config docker/ngrok.yml`).
- Free ngrok rotates domains each restart → run `./docker/ngrok-sync.sh` (reads live tunnel
  URLs from ngrok's local API at :4040 and rewrites both `.env` files), rebuild app
  (NEXT_PUBLIC baked in), `up -d auth`. `ngrok-sync.sh --local` reverts to localhost.
- Free plan gives ONE stable dev domain. Pin it to the SUPABASE tunnel via
  `NGROK_SUPABASE_DOMAIN` (in `docker/.env`) — then Google's callback URL is stable and you
  whitelist it ONCE. The app tunnel can rotate (not referenced by Google). A paid plan is
  only needed for a SECOND stable domain or a custom name.
- `docker/ngrok.yml` is a TEMPLATE using `${NGROK_AUTHTOKEN}` and `${NGROK_SUPABASE_DOMAIN}`.
  Don't run it directly — use `./docker/ngrok-start.sh`, which reads those from `docker/.env`
  (shell env wins), renders `docker/.ngrok.rendered.yml` via envsubst, and starts both
  tunnels. The rendered file is gitignored (contains the authtoken).

### 27. GCP prod deploy: hybrid Cloud Run (app) + Compute Engine VM (Supabase)
Prod runs the Next.js app on Cloud Run (free `*.run.app` HTTPS, scales to zero) and the
self-hosted Supabase stack lift-and-shifted onto ONE Compute Engine VM (`e2-medium`,
`europe-west1`), fronted by Caddy for auto-TLS on a `nip.io` host (`<dashed-static-ip>.nip.io`).
Scripts + full runbook: `deploy/gcp/` and `deploy/gcp/MANUAL_DEPLOY.md`. Hardening lives in
`docker/docker-compose.prod.yml` (Studio/meta behind an `admin` profile — off by default; no
public host ports on db/api-gw/supavisor; firewall allows only 80/443 + SSH). Deploy-specific
traps we hit:
- **Apple Silicon → Cloud Run**: a local `docker build` on an M-series Mac produces an arm64/
  multi-arch OCI image; Cloud Run rejects it (`must support amd64/linux`). Build on Cloud
  Build, or `docker buildx build --platform linux/amd64 ... --push`. (Script 04 uses Cloud
  Build via `deploy/gcp/cloudbuild.yaml`; needs `cloudbuild.googleapis.com` enabled.)
- **`gcloud compute ssh` "insufficient authentication scopes"**: re-auth the user with
  `gcloud auth login` (the stored credential lacked cloud-platform scope).
- **GoTrue Google `redirect_uri` was missing `/auth/v1`**: base compose had
  `GOTRUE_EXTERNAL_GOOGLE_REDIRECT_URI: ${API_EXTERNAL_URL}/callback`. Envoy routes the public
  `/auth/v1/callback` → GoTrue `/callback`, so the advertised URI MUST be
  `${API_EXTERNAL_URL}/auth/v1/callback` (else Google returns `redirect_uri_mismatch`). Fixed
  in `docker-compose.yml`. Whitelist that exact URI in the Google console (gotcha #12).
- **`SITE_URL`/`ADDITIONAL_REDIRECT_URLS` must be the Cloud Run URL** or post-login lands on
  the placeholder/wrong host. Edit on the VM `.env`, then `up -d auth` (NOT `restart`, #8).
- **`SUPABASE_INTERNAL_URL` must be UNSET on Cloud Run** — the app is off the Docker network,
  so server calls fall back to the public nip.io URL; browser+server then share a URL so the
  pinned storageKey keeps PKCE consistent (#10).

### 36. Coach tool schemas must NOT be strict — a rejected tool call silently kills the turn
Symptom: coach chat returns "No response. Try again." for a tool-triggering question (e.g.
"fastest 1km segment"), HTTP 200, no route error. Plain non-tool chat works.
Root cause (found via a temporary `onError` stream callback — logs showed it):
`AI_InvalidToolArgumentsError: Invalid arguments for tool getBestSplits: Value:
{"limit":1,"activityId":"latest"}`. The model passed `activityId:"latest"` for "most recent
run", but the schema was `z.string().uuid()`. The AI SDK rejects the WHOLE tool call before it
runs; Mastra 0.24 then ends the turn (`finishReason:"tool-calls"`, empty text, 1 step) → 0
chunks → empty stream. No exception reaches the route, so it's invisible without the callback.
Rule: coach tool `inputSchema` fields the MODEL fills should be permissive — avoid
`z.string().uuid()` and other strict refinements on model-supplied values. Accept a plain
string and validate INSIDE `execute`:
  - optional id (getBestSplits.activityId): ignore it unless `isUuid()` (helper in tools/index.ts).
  - required id (updateSessionStatus.sessionId): if not `isUuid()`, RETURN a graceful
    `{ success:false, error:'…call getPlannedSessions first…' }` the model can relay — don't throw.
`z.enum([...])` is fine (constrained choice the model picks from). Also: `streamAgentText` now
passes a permanent `onError` logger (`[ai/agent] stream onError`) + `maxSteps:6`, so this class
of silent failure is never invisible again. Regression tests in tools/index.test.ts assert both
schemas accept the non-UUID args that used to kill the turn.
FOLLOW-UP #1 (date lookups): added an optional `date` ("YYYY-MM-DD") param to getBestSplits +
a date filter in computeBestSplits, so "my run on <date>" resolves without the model guessing an
activityId. Good, but revealed the REAL root cause below.

FOLLOW-UP #2 — THE ACTUAL ROOT CAUSE (`.optional()` ≠ optional under strict function calling):
"Fastest segment on a run on <date>" kept failing. The full onError payload (reassemble the
multi-line Cloud Run entries — `gcloud logging read` splits the stack) showed:
  code:"invalid_type", expected:"string", received:"undefined", path:["activityId"], "Required"
i.e. the model sent `{"limit":1,"date":"2026-10-10"}` (correctly omitting activityId) and
validation rejected it because **activityId was treated as REQUIRED** — even though it was
`z.string().optional()`. Cause: OpenAI function-calling STRICT mode (used on the AI SDK v4 +
Mastra path) emits EVERY property as `required` in the JSON schema; an `.optional()` Zod field
is still required at the wire, so OMITTING it → `received: undefined` → AI_InvalidToolArgumentsError
→ silent dead turn. (Plain `zodSchema()`/`zod-to-json-schema` in isolation say required:undefined,
which is why isolated probes mislead — the strict-mode requirement is applied at the call layer.)
FIX (the one that works): model-facing optional fields must be `.nullable().default(null)`, NOT
`.optional()`. That makes the field ALWAYS PRESENT (defaults to null when the model omits it),
so "Required" can't fire, and the JSON type becomes `["string","null"]`. Normalise null→default
in execute(). Applied to getBestSplits (limit/date/activityId) and updateSessionStatus (notes).
Verified: `zodSchema(z.object({activityId:z.string().nullable().default(null)}))` → required
undefined, and safeParse({limit:1,date:"..."}) fills activityId:null.
RULE for ALL coach tool schemas: optional model inputs = `.nullable().default(null)` (never bare
`.optional()`); no `.min/.max/.uuid`; validate/clamp/UUID-check in execute(). Treat inputSchema
as a loose wire contract, not a validator. Regression tests assert the exact prod args pass.
NOTE: this, not the AI SDK version, was the real cause of the long "No response" saga. The
version-pinning (#35) and streamAgentText version-selection were still correct/necessary, but
the empty tool-turn was a schema bug. A full AI SDK v5 / Mastra upgrade would NOT have fixed it.

### 35. "No response. Try again." in coach chat = SAME @ai-sdk/openai@3 drift (recurs via volume)
> **RESOLVED by the v5 migration (branch `upgrade/ai-sdk-v5-mastra-1x`).** The stack is now the
> AI SDK **v5-era** line pinned EXACT: `@ai-sdk/openai@4.0.96`, `@ai-sdk/anthropic@4.0.82`,
> `@ai-sdk/google@4.0.99`, `ai@7.0.143`, `@mastra/core@1.78.0`. The `@ai-sdk/openai@4` model
> reports `specificationVersion: 'v4'` (a v5-generation value), and `@mastra/core@1.x`'s single
> standard `agent.stream()` accepts the v5 generation (v2/v3/v4). The whole v1/v2
> `stream()`/`streamLegacy()` ambiguity — and the `streamAgentText` detection shim that existed
> to tolerate it — are GONE: `streamAgentText` now just calls `agent.stream(messages, {maxSteps,
> onError})` directly and returns its `MastraModelOutput` (`.textStream` unchanged for the
> routes). The `resolveModel` preflight now warns if the spec version is NOT one of v2/v3/v4
> (i.e. a stray drift BACK to the legacy `@ai-sdk/openai@1` / spec `'v1'`, which the standard
> stream rejects). The drift mechanics below (anonymous `node_modules` volume, `npm ci` in the
> container) still apply — only the version target changed from v4→v5.
> Historical account below kept for context.
Symptom: a chat question that triggers a tool (e.g. "fastest 1km segment" → getBestSplits)
returns empty text; client shows "No response. Try again." The POST is HTTP 200 (no server
error logged) because the empty stream isn't an exception at the route level.
Reproduced locally by running the chat path for a hardcoded user via a throwaway debug route:
`streamAgentText` threw `V2 models are not supported for streamLegacy` — because `agent.stream()`
first threw a wrong-method error (model was `v3`/openai.responses), the fallback ran
`streamLegacy()`, and THAT also threw. Both methods reject a v3 model → empty/err.
Root cause: AGAIN the container's `@ai-sdk/openai` was `3.0.99` (should be `1.3.24` per lockfile).
It RECURS because the compose `app` service mounts an anonymous volume at `/app/node_modules`
(gotcha #16) that PERSISTS across `docker compose up/restart` — so a one-time bad
`npm install @ai-sdk/...@3` sticks until the volume is wiped. `docker compose restart` and even
`up` reuse the stale volume; the image's correct deps don't win.
Fix (local): `docker exec sportai-app sh -lc 'cd /app && npm ci'` then
`docker compose --env-file .env restart app`. To fully clear it, recreate without the volume:
`docker compose --env-file .env up -d --force-recreate --renew-anon-volumes app`.
Verify: `docker exec sportai-app node -e "console.log(require('@ai-sdk/openai/package.json').version)"`
→ `1.3.24`, and model spec → `v1`.
Fix (prod/Cloud Run): the production image (`runner` stage, no volume) is built by Cloud Build
from the lockfile via `npm ci`, so a FRESH deploy (`04_deploy_app_cloudrun.sh`) with the current
lockfile (`@ai-sdk/openai@1.3.24`) produces a correct image. If prod shows the empty-response
symptom, redeploy. Do NOT rely on `restart`.
SECOND, DISTINCT cause of the SAME "No response" symptom (found later, prod): even with the
CORRECT v1 model (`openai.chat`, `@ai-sdk/openai@1.3.24`), chat returned empty. Reason:
`agent.stream()` called on a v1 model does NOT throw at the `await` — it resolves to a stream
that only errors when ITERATED. The old `streamAgentText` wrapped just the `await` in try/catch,
so the deferred error escaped into the chat route's `mid-stream` catch, which swallowed it →
empty text. The `streamLegacy()` fallback never ran. (`streamLegacy()` on that model works
perfectly — proven by probing `agent.stream` vs `agent.streamLegacy` separately in a temp
route.) Fix: `streamAgentText` now DECIDES up front from `agent.getLLM().getModel()
.specificationVersion` — v2 → `stream()`, else (v1/unknown, our pinned v4 default) →
`streamLegacy()` — with a single cross-method retry only for the throw-at-await case. Never rely
on catching a wrong-method error around the `await`; it can be deferred to iteration.
Debugging technique that cracked it: a temporary token-guarded route
(`app/src/app/api/zdebugchat`) that builds the agent for a given user and reports
`chunks`/`len`/`preview` for `stream()`, `streamLegacy()`, and `streamAgentText()` separately —
run it in prod, read the log, delete it. (Don't prefix the route folder with `_`; Next excludes
those from routing.)
Permanent fix (DONE): `@ai-sdk/openai`/`anthropic`/`google`, `ai`, and `@mastra/core` are now
pinned EXACT in package.json (no `^`) at the known-good v4 line — `@ai-sdk/openai@1.3.24`,
`ai@4.3.19`, `@mastra/core@0.24.9` — so a stray `npm install` can't float them to v5/v3. Also
added a boot preflight: `resolveModel` (lib/ai/provider.ts) logs a loud one-time
`console.error` if the created model's `specificationVersion !== 'v1'`, so future drift is
visible in logs instead of a cryptic empty response.
Why pinned to v4, NOT "latest": latest is `@ai-sdk/openai@4.0.91` / `ai@7` / `@mastra/core@1.76`
(a v5-era stack). Those produce v2/v3 models that `@mastra/core@0.24` rejects — exactly this
bug. Moving to latest is a REAL migration (Mastra 0.24→1.76 major, `ai` 4→7, drop
`streamLegacy` for `stream()`-only), deliberately NOT bundled into the "pin" task. Do it as its
own change with full chat/insight testing if/when desired.

### 34. Strava connect failed in prod: null athlete_id — missing migration + fragile NOT NULL
Symptom (deployed only): `Failed to save strava connection: null value in column "athlete_id"
of relation "strava_connections" violates not-null constraint`.
Two compounding causes:
1. `athlete_id` was NOT NULL but populated only from the OAuth token response's `athlete`
   block, which Strava does NOT reliably include (absent on refresh; can be absent on the
   code exchange too). It's denormalised DISPLAY data — the row's identity is the PK `user_id`.
2. Likely the prod DB was also missing later migrations: `03_supabase_up.sh` DOES apply all
   `migrations/*.sql` (the "001–010" text was stale, now fixed), but that only runs on a fresh
   deploy — a prod stack that was already up before 011/012/013 existed won't have them until
   you apply them manually (migrations are applied MANUALLY, gotcha #4).
Fix (both layers):
- `013_strava_athlete_id_nullable.sql` drops the NOT NULL (defense in depth).
- `saveConnection` now falls back to `getAuthenticatedAthlete` (`GET /athlete`) when the token
  response lacks the athlete block, but ONLY on first connect (detected via `scope != null` —
  scope is passed on connect, omitted on refresh), so the display fields still get populated.
Apply a NEW migration to an ALREADY-RUNNING prod (don't re-run script 03):
  gcloud compute ssh sportai-supabase --zone europe-west1-b --command \
    'cd ~/sportai && git pull && sudo docker exec -i sportai-db psql -U postgres -d postgres \
       < supabase/migrations/013_strava_athlete_id_nullable.sql'
Then redeploy the app (script 04) so the code fallback ships too.

### 33. Mastra streaming version errors = DRIFTED container deps (not a code bug)
> **UPDATE after the v5 migration (branch `upgrade/ai-sdk-v5-mastra-1x`):** the stack is now
> AI SDK v5-era + `@mastra/core@1.78.0` (see #35 for the exact pins). `streamAgentText` no longer
> tries `stream()` then falls back to `streamLegacy()` — that defensive shim is DELETED. There is
> one correct method now: Mastra 1.x standard `agent.stream()` for v5 models (our provider emits
> `specificationVersion:'v4'`, accepted by the standard path). `streamLegacy()` is for v1 models
> only, which we no longer produce. The container-drift mechanics (anonymous `node_modules`
> volume → `npm ci` in the container) below STILL apply; only the correct pinned versions
> changed. Historical v4-era account below kept for context.
Symptoms (seen in sequence, confusingly contradictory):
- `V2 models are not supported for streamLegacy. Please use stream instead. { modelId:'gpt-4o' }`
- then after switching to stream(): `Agent is using AI SDK v4 model (openai.responses:gpt-4o)
  which is not compatible with stream(). Please use ... streamLegacy()`
BOTH methods rejecting the SAME model is the tell. Root cause: the DOCKER CONTAINER's
`node_modules` (its own anonymous volume, gotcha #16) had drifted to **`@ai-sdk/openai@3.0.99`
+ `@ai-sdk/provider@3`** (model reports `specificationVersion:'v3'`, provider `openai.responses`),
while `package.json`/`package-lock.json` and the HOST pin **`@ai-sdk/openai@1.3.24`**
(`specificationVersion:'v1'`, `openai.chat`). `@mastra/core@0.24.9` only understands AI SDK v4
(v1 models, `streamLegacy`) and v5 (v2 models, `stream`) — the v3 provider packages map to
NEITHER gate, so every stream method throws. A `^1.3.24` range can't resolve to 3.x, so this
came from a manual `npm install @ai-sdk/...@latest` run INSIDE the container at some point.
Fix (the actual one): resync the container to the lockfile —
`docker exec sportai-app sh -lc 'cd /app && npm ci'` then `docker compose --env-file .env
restart app`. Verify: `docker exec sportai-app node -e "console.log(require('@ai-sdk/openai/package.json').version)"`
→ must be `1.3.24`, and the model's `specificationVersion` → `v1`.
Defensive code kept: `streamAgentText(agent, messages)` in `lib/ai/agents/coach.ts` tries
`stream()` and, ONLY on Mastra's specific wrong-method error, falls back to `streamLegacy()`
(both expose `.textStream`). This handles a legit v1-or-v2 model, but it CANNOT save a v3/drifted
install where both methods reject — that must be fixed at the dependency level.
Diagnostic one-liner: compare `docker exec sportai-app node -e "..."` vs host for
`@ai-sdk/openai` version; if they differ, the container drifted — `npm ci` in the container.
NOTE: the `@ai-sdk/*-v5` + `ai-v5` packages in node_modules/lockfile are NOT ours and NOT a
stray experiment — they are declared DEPENDENCIES of `@mastra/core@0.24.9` (it bundles the AI
SDK v5 stack via npm aliases for its `stream()` path). Do NOT remove them. Our app code uses
the v4 stack (`@ai-sdk/openai@1.3.24` → v1 models) exclusively; grep confirms no `-v5` imports
in src/. The Dockerfile already uses `npm ci` (lockfile), so clean image builds are correct —
the only drift vector is a manual `npm install` run inside the live container.

### 32. Which Strava account connects = Strava's browser session, not our Google login
Our connect flow is independent of app login — `/api/integrations/strava/connect` just
redirects to Strava's authorize page, and STRAVA picks the account from whatever session is
logged in at strava.com (which may itself be a Google/Apple/FB login on Strava's side). It can
LOOK like we linked the user's Google identity to Strava; we didn't. To connect a DIFFERENT
Strava account the user must log out at strava.com (https://www.strava.com/logout) first, then
reconnect — there's nothing to change server-side per account.
- We send `approval_prompt=force` (client.ts `buildAuthorizeUrl`) so the authorization screen
  always shows on reconnect; note `force` does NOT provide an account switcher — it still uses
  the logged-in Strava session. Logging out is the only reliable way to switch accounts.
- Settings UI (strava-settings.tsx) explains this near the Connect/Disconnect buttons with a
  "log out of Strava first" link, in both connected and not-connected states.
- One app user = ONE Strava connection (`strava_connections.user_id` PK). Connecting a second
  Strava account for the SAME app user REPLACES the first (upsert on user_id). Supporting two
  Strava accounts for one user simultaneously would need a schema change (drop the PK-on-user).

### 31. Strava app has an ATHLETE-CAP (not a code bug) + shared rate limit
Multi-user is already handled correctly (one encrypted token row per `user_id` in
`strava_connections`). The "only one user can connect" symptom is a **Strava API application
quota**, set in the Strava dashboard (strava.com/settings/api), NOT in our code:
- New apps start at **1 athlete**; a 2nd user authorizing gets `403 Limit of connected
  athletes exceeded`. Self-upgrade to **10** athletes instantly in the API Settings dashboard
  (no review); beyond 10 (up to 9,999) requires submitting the app for review. A Strava
  subscription is a prerequisite for API access at all tiers.
- Strava uses **403 for BOTH** "insufficient scope" and "athlete-limit exceeded", so
  `classifyStravaError` (client.ts) disambiguates on the body text
  (`/limit of connected athletes/i`) → `STRAVA_ATHLETE_LIMIT` sentinel. This 403 fires during
  the **token exchange** (a new user authorizing), so it's handled in the callback → redirect
  `/settings?strava=athlete_limit` with a clear "owner must raise the cap" banner, and in
  `errors.ts` / the coach tool.
- Compliance note for when you apply for >10: Strava rejects apps that expose athlete data to
  third-party AI tools. The coach must operate on our STORED normalized activities, never
  forward raw Strava API responses to the LLM.
- **Shared rate limit** (200 req/15 min, 2,000/day for the WHOLE app, all users). Import is
  capped at `MAX_IMPORT_BATCH=50`/call, runs sequentially with a small delay, and on a 429
  mid-import STOPS (marks the rest skipped, sets `result.rateLimited`) instead of hammering.
  `getActivityStreams` is best-effort EXCEPT it rethrows 429/401 so the loop can bail.
- Sentinels live in `client.ts` (`STRAVA_UNAUTHORIZED/RATE_LIMITED/ATHLETE_LIMIT`); map them
  via `stravaErrorResponse`. `saveConnection(admin, userId, token, scope?)` — pass `scope` only
  on first connect; refresh omits it so the column isn't clobbered.

### 30. `encrypt_api_key`/`decrypt_api_key` fail with "pgp_sym_encrypt does not exist" — search_path
Symptom: connecting Strava fails with the callback's generic "Something went wrong" and the
dev log shows `ERROR: function pgp_sym_encrypt(text, text) does not exist`. Also affects AI
provider key encryption (same functions) — it just hadn't been exercised.
Cause: Supabase installs **pgcrypto into the `extensions` schema**, not `public`. The
`encrypt_api_key`/`decrypt_api_key` functions (migration 007) were pinned
`SECURITY DEFINER SET search_path = public`, which EXCLUDES `extensions`, so pgcrypto's
`pgp_sym_encrypt`/`pgp_sym_decrypt` aren't resolvable inside the function body. (The DB's
DEFAULT search_path is `"$user", public, extensions`, so a direct call OUTSIDE the function
works — which masks the bug until something calls the function.)
Fix: migration `012_fix_crypto_search_path.sql` redefines both with
`SET search_path = public, extensions` (CREATE OR REPLACE, idempotent). Verify:
`select public.decrypt_api_key(public.encrypt_api_key('x'))='x';` → `t`.
Related trap: the `011_strava.sql` migration must actually be applied — `strava_connections`
missing also surfaces as the same generic callback error (the upsert fails). Check with
`select to_regclass('public.strava_connections');`. Migrations are applied MANUALLY (gotcha
#4) — a new migration file does nothing until you run it.

### 29. Login access allow-list is APP-side (Google has none), enforced in TWO places
Google OAuth can't restrict which emails sign in, so access control is the `allowed_emails` table
(edited in the admin portal, see #122) + `lib/auth/allow-list.ts` (`isEmailAllowed`, exact +
case-insensitive). The `ALLOWED_EMAILS` env var it used to read is gone.
- **Fail-OPEN when the table is empty**: no saved email disables the gate (everyone with a
  valid Google login is allowed) — intentional for local dev. Add an email to turn gating on.
- **Enforced in TWO places, both needed**:
  1. OAuth callback (`api/auth/callback/route.ts`): by the time it runs,
     `exchangeCodeForSession` has ALREADY created the `auth.users` row + session + fired the
     `handle_new_user` profile trigger. So rejecting isn't just a redirect — we `signOut()`
     AND `createAdminClient().auth.admin.deleteUser(id)` to avoid an orphan account, then
     redirect `/login?error=not_allowed`. Deleting needs the SERVICE-ROLE client.
  2. Middleware (`lib/supabase/middleware.ts`): re-checks every request so removing someone
     from the list kills their EXISTING session (signOut + bounce). Middleware uses the
     anon-key client so it canNOT delete the user — deletion only happens at the callback.
- Login page maps `error=not_allowed` to a friendly message (else it renders the raw code).
- The list is app logic in the database, NOT `docker/.env` (it's not GoTrue config). A change reaches
  every instance within 30 s, no restart.

### 28. Strava is a DATA integration (import activities), NOT a login provider
Login is **Google-only** now (login-form.tsx has a single Google button; Apple/Facebook/Strava
login buttons were removed). Strava is a separate per-user OAuth *connect* under
`/api/integrations/strava/*`, wired entirely in the Next.js app — it does NOT touch GoTrue and
is unrelated to the `GOTRUE_EXTERNAL_*` config. Traps:
- **Two different callbacks**: Google's redirect URI is the Supabase gateway
  `:8000/auth/v1/callback`; Strava's is the APP route `:3000/api/integrations/strava/callback`.
  The Strava app's "Authorization Callback Domain" must be the APP host (localhost / app ngrok
  host / Cloud Run domain), domain-only (no scheme/path) — using the Supabase host fails.
- **Creds live in `app/.env.local`** (`STRAVA_CLIENT_ID`/`STRAVA_CLIENT_SECRET`), read
  server-side by the app — NOT in `docker/.env` (that's for GoTrue). The client secret must
  never reach the browser; all Strava calls are server-side.
- **Tokens are encrypted** with the SAME pgcrypto helpers as AI keys (`encrypt_api_key` /
  `decrypt_api_key`, service_role only). So the one-time `app.encryption_key` GUC MUST be set
  (install step 4) or connect fails with `app.encryption_key not set`. Decryption needs the
  service-role admin client — that's why `buildCoachTools(supabase, userId, admin?)` gained an
  optional admin param and the chat route now creates `admin` BEFORE building the agent.
- **Dedup = `external_id = strava_<activity.id>`**, reusing the activities
  `UNIQUE (user_id, external_id)` constraint. The file-upload route and the Strava importer now
  share one write path (`lib/activities/insert-normalized.ts`) so dedup/stream-insert behave
  identically; a 23505 unique-violation is treated as a skip, not an error.
- **On token refresh Strava returns no athlete block and no scope** — `saveConnection` only
  writes the fields it actually has (never nulls `scope`/`athlete_*` on refresh via upsert).
- **react-hooks/set-state-in-effect** is an ERROR in this repo's eslint (not caught by
  `npm run build`, only `npx eslint`). Don't call `setState` synchronously in a `useEffect`
  body: fetch-then-apply in a `.then` (see strava-import-panel.tsx), or derive initial state in
  a `useState(() => ...)` initializer (see strava-settings.tsx banner). Run `npx eslint <paths>`
  on new client components before claiming done.
- Migration: `supabase/migrations/011_strava.sql` (`strava_connections`, RLS owner-scoped).

### 26. Migrating data between two Supabase stacks: app-data + UUID remap, NOT a full auth dump
Symptom (first attempt, `pg_dump --data-only` of `auth`+`storage`+`public`): a wall of
`must be owner of table <auth/storage table>` and `permission denied: RI_ConstraintTrigger... is
a system trigger`, then a cascade of `insert or update ... violates foreign key ... user_id not
present in table "users"`. Net: NOTHING imported.
Cause (two independent issues):
1. `auth.*`/`storage.*` tables are owned by `supabase_auth_admin`/`supabase_storage_admin`, not
   `postgres`. Restoring `--data-only` as `postgres` can't disable their triggers → COPY
   rejected → `auth.users` never loads → every user-scoped FK fails downstream.
2. The two stacks minted DIFFERENT `auth.users.id` for the SAME person (each Supabase creates
   its own UUID at first Google login). Forcing local auth in collides (`duplicate key (email)`)
   and fights the identity prod already created.
Fix (the pattern — see `deploy/gcp/05b_migrate_appdata_remap.sh`): migrate ONLY the `public`
app tables + `storage.objects`, and REMAP the local user UUID → the prod user UUID everywhere
(user_id, profiles.id, storage.objects.owner, and the storage path). Restore as `postgres`
(owns public). Use `pg_dump --data-only --no-owner --column-inserts` (plain INSERTs also dodge
the PG17 `\restrict` directive that older psql rejects — `backslash commands are restricted`).
Get both UUIDs first: `select id,email from auth.users;` on each stack.

### 25. Supabase Storage file backend: files live under the user UUID in the on-disk PATH
Storage (`STORAGE_BACKEND=file`) stores objects on the `storage-data` volume at
`.../<bucket>/<user-uuid>/...`, and storage RLS checks that the path's user-folder matches
`auth.uid()`. So when remapping a user (gotcha #26), you must rename the on-disk UID folder
local→prod IN ADDITION to updating `storage.objects` rows — otherwise the files exist but RLS
hides them from the new user. Verify with `find /data -type f -path "*<prod-uid>*"`.

### 24. Docker Desktop on macOS doesn't reliably share `/var/folders` mktemp dirs
Symptom: a file (e.g. a `tar`) written INSIDE a container to a `-v "$WORK":/backup` mount is
visible in-container (`ls` shows it, non-zero size) but the HOST-side `[ -s "$WORK/file" ]`
check sees nothing — so a "copy the archive" step silently skips. Cause: `mktemp -d` returns a
path under `/var/folders/...` which Docker Desktop's file sharing doesn't sync back to the host
reliably. Fix: use a temp dir under `$HOME` (shared by default) for any host↔container file
handoff on macOS. Bit us in the storage-file migration; `05c_migrate_storage_files.sh` uses
`mktemp -d "$HOME/.sportai-migrate.XXXXXX"`.

### 23. LLM hallucinates numbers the tools don't provide — compute, don't estimate
Symptom: coach reported a "fastest 1km" ~1 min/km faster than reality. Cause: getRecentActivities
only returns AVERAGE pace; there was no tool for peak/segment data, so the LLM invented a
plausible "fastest" figure. Averages are always slower than a best split, so any "fastest X"
derived from an average is a hallucination.
Fix (two layers):
1. Compute it server-side: `lib/ai/splits.ts` `computeBestSplits()` finds the fastest rolling
   window (400m/1km/1mile/5km/10km) from the GPS `latlng` stream (falls back to integrating the
   pace stream for treadmill). Exposed via the `getBestSplits` tool. Verified against real data:
   avg 5:41/km run → fastest 1km 5:29 (realistic, not the fabricated ~4:40).
2. Prompt guardrail: "only state a number if it came from a tool result this conversation;
   never derive 'fastest' from an average; if a tool returns null, say you don't have it."
General rule: when the coach needs a metric, there must be a TOOL that computes it from real
data. Don't rely on the LLM to derive peak/segment/aggregate values from summaries — add a
typed tool (this is also why we favour typed tools over the athlete asking open-ended MCP SQL).

### 23. No hover-only controls on touch — especially destructive ones
Symptom: session note saved (POST 201) then vanished; logs showed a DELETE right after. The
note "disappeared on refresh".
Cause: the delete button used `opacity-0 group-hover:opacity-100`. On mobile there's no hover,
so it was an INVISIBLE but still-tappable delete target at the note's edge — an accidental tap
deleted the note with no feedback.
Fix: never hide interactive controls behind hover-only on touch. Destructive controls must be
(a) visible on mobile, (b) confirmed. session-notes.tsx: delete icon is `md:opacity-40`
(hover-to-full on desktop, visible on mobile) + a `confirm()` dialog. Audit other
`opacity-0 group-hover` interactive elements for the same trap.

### 22. coaching_messages is shared across surfaces — chat history is an ALLOWLIST
Many surfaces write to `coaching_messages` (intentionally, for RAG recall): the coach chat
(`kind='chat'`), post-session insights (`kind='post_session_insight'` + `activity_id`), and
session voice notes (`kind='session_voice_note'`). Every row MUST set `metadata.kind`.
The chat-history query is an ALLOWLIST — `metadata->>kind = 'chat'` — NOT a denylist. This is
deliberate: a denylist (`neq post_session_insight`) leaked each NEW kind into the chat feed
until someone remembered to exclude it (this bit us twice: insights, then session notes). With
the allowlist, any new mirrored kind is excluded automatically. Migration
`009_coaching_message_kind.sql` backfilled all legacy rows to `kind='chat'` and indexed
`(user_id, metadata->>kind)`, so the allowlist misses nothing genuine.
Rule: any NEW writer to `coaching_messages` sets its own `metadata.kind`; only `'chat'` shows
in the chat feed; each non-chat kind renders on its own surface.

### 21. Readiness/TSB math needs a sparse-data guard
Symptom: coach reports "0/100 fatigued" for an athlete who just did one easy run and is
actually fresh.
Cause: ATL/CTL/TSB models need weeks of consistent data. With little history, a single recent
run makes ATL spike above a near-zero CTL → large negative TSB → the old `score = 50 + tsb*2`
scaling floored at 0. Pure garbage-in on sparse data.
Fix: `lib/ai/readiness.ts` `computeReadiness()` is the single source of truth (used by chat
route AND getTrainingLoad tool). It (a) returns a neutral/fresh score (80) with an explanatory
message when data is insufficient (< 6 sessions OR CTL < 5 OR span < 10 days), and (b)
normalises TSB by CTL (`65 + ratio*35`) so fatigue is relative to the athlete's own base. The
coach system prompt also instructs: low CTL = little history, NOT fatigue. Verified across
sparse/established/overloaded scenarios.

### 20. MCP was intentionally REMOVED from the app runtime (typed tools only)
Decision: the CoachAgent uses typed Mastra tools only (getRecentActivities, getTrainingLoad,
getPlannedSessions, getUserProfile, updateSessionStatus). MCP is NOT wired into the app.
Rationale:
- Typed tools are safe (RLS-enforced), fast, testable, and deploy anywhere.
- stdio MCP (spawning `uvx mcp-server-*`) CANNOT run on Vercel (no subprocess) — it was a
  local-dev-only convenience that wouldn't survive production.
- Supabase MCP = LLM-generated SQL with a service-role key → RLS bypass / multi-tenant
  footgun. Prefer adding typed aggregation tools (e.g. getStats, getPersonalBests) instead.
- Long-term memory: use the existing pgvector `coaching_messages.embedding` +
  `search_coaching_messages` (planned RAG), not mem0.
If MCP is genuinely needed later, use a REMOTE (HTTP) MCP service, not stdio, and re-add
`@mastra/mcp`. `app/src/lib/mcp/config-example.json` still documents Kiro IDE MCP (dev tooling).
Still true: "AI is not configured" = buildCoachAgent threw — check `[ai/chat] failed to build
agent` logs for the real cause before assuming a missing key. (MCPClient, if ever re-added,
must be a process singleton — Mastra throws on duplicate identical configs.)

### 19. Mobile "Failed to fetch" on upload — snapshot the File to memory at pick time
Symptom: file upload works on desktop but fails on mobile with "Failed to fetch"; the request
never reaches the server/tunnel; often only SOME files fail (not all).
Cause: on Android Chrome, a `File` picked from Downloads/Drive/Recent can have its underlying
OS handle revoked between selection and the later `fetch`. When `fetch` streams the body it
throws "Failed to fetch" BEFORE sending anything — which looks like a network/tunnel bug but
isn't. This is NOT ngrok (was misdiagnosed as such initially).
Fix: `ActivityUploader` snapshots each picked file into an in-memory `Blob`
(`file.arrayBuffer()`) immediately in `addFiles`, and uploads that Blob — independent of the
OS file handle. Shows "Reading…" while snapshotting; "Could not read file — re-pick it" if the
handle is already dead. Apply the same pattern to any future mobile file upload (nutrition
photos, voice notes).

### 18. ngrok free tier breaks fetch/POST via the browser interstitial (dev-only, env-gated)
Symptom: a feature works on localhost but fails only through the ngrok URL (e.g. file upload
"failed" on mobile, succeeds on desktop). The POST gets ngrok's HTML warning page, not JSON.
Cause: ngrok free tier serves a browser interstitial on requests lacking
`ngrok-skip-browser-warning` (https://ngrok.com/abuse). Page navigations pass it after a
one-time click-through, but `fetch()`/XHR calls don't, so they receive HTML.
IMPORTANT — what does NOT work: ngrok decides the interstitial at its EDGE before the agent
runs, so agent-side `request_header.add` in ngrok.yml does NOT suppress it, and Traffic
Policy add-header is explicitly blocked on free accounts. The header must come FROM the
browser.
Fix (kept vendor-neutral + dev-only): `src/lib/http.ts` `http()` wraps fetch and adds the
header ONLY when `NEXT_PUBLIC_TUNNEL_MODE === 'ngrok'` — so production fetches are pristine.
The browser Supabase client (`lib/supabase/client.ts`) injects the same header via its
`global.fetch` option, also gated on tunnel mode (its calls hit the separate Supabase
tunnel). `ngrok-sync.sh` sets `NEXT_PUBLIC_TUNNEL_MODE=ngrok` and clears it on `--local`.
New client→API calls should use `http()` not raw `fetch`. Cleaner long-term options: a custom
domain on ngrok (paid) or Cloudflare Tunnel (free) have no interstitial and need no app code.

### 17. FIT files come in variants — only activities are importable
`.FIT` is a container format: **activity** (recorded workout, has session + timed records),
**course/route** (planned route, distance-based waypoints, no session), and **workout/plan**
(structured targets). Only activity FITs are real recorded data. The parser
(`lib/importers/fit.ts`) rejects course/workout files with a clear message and requires timed
records. Coros/Garmin export both — users may accidentally pick the course file (often named
`Course...`). The upload route logs parse failures via `console.error('[activities/upload]...')`.

### 16. New npm deps must be installed INSIDE the Docker app container too
Symptom: `Module not found: Can't resolve '<pkg>'` at build/runtime even though the package
is in package.json and in the host `node_modules`.
Cause: the compose `app` service mounts an ANONYMOUS volume at `/app/node_modules`
(`- /app/node_modules` in docker-compose.yml) to keep container deps separate from the host.
A host-side `npm install` does NOT populate that volume.
Fix: after adding a dependency, install it in the container and restart:
```bash
docker exec sportai-app npm install
docker compose --env-file .env restart app
```
(Or rebuild the image: `docker compose --env-file .env up -d --build app`.) When running the
app on the HOST instead (`npm run dev`), a plain `npm install` is enough.

### 15. Middleware must not redirect /api/* routes to the login page
API routes do their own auth and return JSON (401/403). If middleware redirects
unauthenticated `/api/*` requests to `/login` (307 → HTML), client `fetch()` calls receive
an HTML page instead of JSON and break with confusing parse errors. Middleware short-circuits
`pathname.startsWith('/api/')` and lets the route handle auth itself. (Note: `/api/auth/*` is
also covered by this — it no longer needs a separate public-route entry.)

### 14. Post-login redirects bounce to localhost instead of the ngrok URL
Symptom: OAuth/login succeeds but the app redirects to `http://localhost:3000/...` instead
of staying on the ngrok URL.
Cause: `new URL(request.url).origin` and `request.nextUrl` reflect the INTERNAL address the
Next.js server received the proxied request on (localhost:3000), not the public tunnel host.
Fix: build all auth redirects from the forwarded host. `app/src/app/api/auth/callback/route.ts`
has `resolvePublicOrigin()` (x-forwarded-host/proto → NEXT_PUBLIC_APP_URL → request origin),
and `lib/supabase/middleware.ts` rewrites `url.host`/`protocol` from `x-forwarded-host` on all
its redirects. Any NEW redirect in auth/server code behind the proxy must do the same, or it
will leak localhost.

### 13. 403 on /_next/static/* through ngrok → allowedDevOrigins
Symptom: `GET https://<ngrok>/_next/static/chunks/....js 403 (Forbidden)`; app shell won't
load through the tunnel. Dev-server log shows "Blocked cross-origin request to Next.js dev
resource".
Cause: Next.js blocks cross-origin requests to `/_next/*` dev resources by default. The ngrok
host is a different origin than `localhost`, so chunks 403.
Fix: `allowedDevOrigins` in `app/next.config.ts` includes `*.ngrok-free.app` /`*.ngrok.app`/
`*.ngrok.io` wildcards, PLUS reads `NEXT_ALLOWED_DEV_ORIGINS` (comma-separated) which
`ngrok-sync.sh` sets to the exact rotating app host (belt-and-suspenders, since wildcard
support has been buggy in some Next versions). Restart the dev server after changes. This
only affects `npm run dev` — a production build (`npm start`) has no dev-resource guard.

### 12. Google OAuth needs the redirect URI, NOT a JavaScript origin
This app uses the server-side authorization-code flow (browser → Supabase → Google →
Supabase `/auth/v1/callback`). The browser never calls Google via JS, so **Authorized
JavaScript origins** are NOT needed. Only **Authorized redirect URIs** matter, and it must be
the Supabase gateway callback (`:8000/auth/v1/callback` or the ngrok Supabase URL), NOT the
app's `:3000/api/auth/callback`. Use `localhost` consistently (Google treats `localhost` and
`127.0.0.1` as distinct origins).

### 10. PKCE verifier not found — browser and server clients must share a storageKey
Symptom: OAuth callback fails with `pkce_code_verifier_not_found` (HTTP 400); user bounces
back to `/login?error=auth_callback_failed`.
Cause: `@supabase/ssr` derives the auth cookie name from the Supabase URL's project ref.
Our browser client uses the PUBLIC url (`localhost:8000`) and the server client uses the
INTERNAL url (`api-gw:8000`) — so they compute DIFFERENT cookie keys. The verifier written
by the browser is never found by the server callback.
Fix: pin an explicit `storageKey` (`SUPABASE_STORAGE_KEY` in `lib/supabase/config.ts`) and
`flowType: 'pkce'` on ALL three clients (browser, server, middleware) so cookie names match
regardless of URL. After changing the storageKey, clear existing `sb-*` cookies in the
browser or old cookies linger under the previous key.

### 9. Auth middleware must whitelist `/api/auth/*` and static assets
The OAuth callback route (`/api/auth/callback`) runs BEFORE the user has a session — it's
the thing that creates the session by exchanging the code. If middleware treats it as
protected, it redirects to `/login?redirectTo=%2Fapi%2Fauth%2Fcallback` and the code
exchange never happens (symptom: OAuth completes at Google but you land back on login).
Public routes list must include `/api/auth` (not just `/auth/callback`). Also skip static
assets (`/manifest.json`, icons, images) or they get bounced to login too.
See `app/src/lib/supabase/middleware.ts`.

Note: the middleware entry file is `app/src/proxy.ts` (Next.js 16 renamed `middleware.ts`
→ `proxy.ts`; the exported function is `proxy`, not `middleware`).

### 8. `docker compose restart` does NOT reload env vars or compose config
This is the single most common trap when editing `.env` or `docker-compose.yml`.
`restart` reuses the existing container as-is. To apply config changes you MUST recreate:
```bash
docker compose --env-file .env up -d <service>   # recreates if config changed
```
Verify a service picked up new env with `docker exec <container> env | grep <VAR>`.
For `NEXT_PUBLIC_*` changes to the app, add `--build` (see gotcha #2).

---

## Image versions (as of August 2025 — from official supabase/supabase)

Keep these in sync with the official compose when upgrading:
- `supabase/postgres:17.6.1.136`
- `supabase/gotrue:v2.189.0`
- `postgrest/postgrest:v14.12`
- `supabase/realtime:v2.102.3`
- `supabase/storage-api:v1.60.4`
- `supabase/postgres-meta:v0.96.6`
- `supabase/studio:2026.08.03-sha-022b374`
- `darthsim/imgproxy:v3.30.1`
- `supabase/supavisor:2.9.5`
- `envoyproxy/envoy:v1.39.0`

When bumping, re-fetch config files from
`https://github.com/supabase/supabase/tree/master/docker/volumes` — the gateway and pooler
configs change between versions.

---

## Conventions

- **Types**: `app/src/types/database.ts` has explicit row interfaces. `Database` is currently
  typed as `any` for dev velocity — regenerate real types with
  `npx supabase gen types typescript` once the schema stabilizes.
- **Supabase clients**: use `lib/supabase/server.ts` (server), `client.ts` (browser),
  `middleware.ts` (session refresh). Never instantiate `createServerClient` directly.
- **AI**: `CoachAgent` in `lib/ai/agents/coach.ts`. Model passed as a provider-qualified
  string (`"openai:gpt-4o"`) to avoid AI SDK ↔ Mastra version mismatches. MCP tools injected
  via `lib/mcp/client.ts`.
- **Verification**: always `npm run build` in `app/` after code changes — it runs the
  TypeScript check. The build passing is the bar before claiming a task is done.
- **AI**: `CoachAgent` (`lib/ai/agents/coach.ts`) uses typed tools only — NO MCP in the app
  runtime (see gotcha #20). Model via `@ai-sdk/*@4` (v5-era) factories; stream via Mastra 1.x
  standard `agent.stream()` (the old `streamLegacy()` shim was removed in the v5 migration — see
  #33/#35).
- **RAG memory**: coaching_messages are embedded on write (`text-embedding-3-small`, 1536-dim,
  `lib/ai/embeddings.ts`). The chat route retrieves relevant past context via the
  `search_coaching_messages` RPC (`lib/ai/memory.ts`) and injects it as a system message.
  pgvector needs the embedding as a string literal `"[0.1,0.2,...]"` (`toPgVector`). Embedding
  is best-effort — if no OpenAI key, it stores null and RAG degrades to recent-window only.
  `POST /api/ai/memory/backfill` embeds pre-RAG rows (idempotent, embedding IS NULL only).
- **Voice = transcript-only**: chat voice and per-session notes transcribe audio via Whisper
  and DISCARD the audio — only the transcript is stored (RAG operates on text). Do not persist
  recordings by default (storage cost + privacy/GDPR). The `audio` bucket + nullable
  `audio_url` exist for a future opt-in "keep audio" preference; leave NULL otherwise.
- **Voice transcription endpoint — SETTLED, DO NOT CHANGE**: use OpenAI
  `/audio/transcriptions` with `language: 'en'` (a spoken-language HINT that fixes
  short-clip mis-detection). The user has decided this at least 3 times. Do NOT switch to
  `/audio/translations` — even though it force-outputs English, the user chose transcription
  so text stays in the spoken language, and i18n is planned for later (then the hint comes
  from `user_settings.language`). If you ever think translation is "better", STOP — it's the
  user's settled call; ask before changing. File: `app/src/app/api/ai/voice/transcribe/route.ts`.
- **Whisper = transcription, NOT translation (locked decision)**: the voice endpoint
  (`app/src/app/api/ai/voice/transcribe/route.ts`) MUST use OpenAI `/audio/transcriptions`
  with a `language` hint (`TRANSCRIBE_LANGUAGE`, currently `en`), so text stays in the language
  spoken. Do NOT switch to `/audio/translations` (force-English output) — the user explicitly
  decided to keep transcription. When i18n lands, drive the hint from
  `user_settings.language`. If tempted to change this for a language issue, ask the user first.
- **English-only for now (i18n deferred to Phase 7)**: don't add per-language logic yet. Voice
  transcription is intentionally pinned to English (`TRANSCRIBE_LANGUAGE='en'`), dates use
  `en-GB`. Seams to change later are marked with `TODO(i18n)` in the code
  (`api/ai/voice/transcribe`, `lib/utils.ts`); `user_settings.language`/`units` columns already
  exist. When you DO add copy, don't hardcode new user-facing strings in a way that's hard to
  extract — but full i18n is a dedicated phase, not incidental work.
- **Security**: never read `.env`/secret files (see `.kiro/steering/security.md`; enforced by
  the `block-secret-reads` PreToolUse hook). `*.env.example` templates are fine to read.
  Never echo secret values into chat, logs, or commits.
- **Testing**: Vitest is set up (`cd app && npm test`; `npm run test:watch`), pinned to
  `vitest@3.2.7` (the app image is now `node:22-alpine`, so vitest 5.x, which needs Node ≥22.12,
  becomes possible once the host Node is ≥22.12). Config: `app/vitest.config.ts` (node env,
  `@/` alias, `src/**/*.test.ts`). The first suite is CHARACTERIZATION tests pinning the
  deterministic AI-adjacent code ahead of the AI SDK v5 / Mastra upgrade: splits math, Strava
  mapping, dedup write path, Strava error mapping, login allow-list, coach-tool wiring (all
  offline — no OpenAI/DB; Supabase is stubbed). Broader coverage (React Testing Library +
  Playwright) still planned for MVP. From MVP onward: every bug fix gets a regression test,
  every new API route gets auth+happy+error tests, every new table gets an RLS isolation test.
- **npm install gotcha**: a FULL `npm install` currently crashes with
  `Cannot read properties of null (reading 'edgesOut')` — an npm bug tripped by
  `@mastra/core@0.24`'s aliased `@openrouter/ai-sdk-provider-v5` (peer `ai@^5`) conflicting with
  our pinned `ai@4`. Use `npm ci` (installs from the lockfile, no tree rebuild) for normal work,
  and `npm install --legacy-peer-deps` when you must change deps. Do NOT delete package-lock.json
  then `npm install` — it fails to even write a lockfile. The committed lockfile is the source of
  truth; `npm ci` is what the Dockerfile and CI use.

---

## Runbook quick reference

```bash
# Full reset (fixes 90% of "stack won't start" issues)
cd docker
docker compose --env-file .env down -v
docker compose --env-file .env up -d
# wait for all 11 services healthy, then:
cd ..
for f in supabase/migrations/*.sql; do docker exec -i sportai-db psql -U postgres -d postgres < "$f"; done
ENC_KEY=$(grep SUPABASE_ENCRYPTION_KEY app/.env.local | cut -d= -f2)
source docker/.env
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" -i sportai-db psql -h 127.0.0.1 -U supabase_admin -d postgres -c "ALTER DATABASE postgres SET app.encryption_key TO '$ENC_KEY';"
```
