# SportAI — AI-Powered Athletic Coaching

A personal coaching platform for multi-sport athletes (running, football, gym) with voice-first AI interaction, training plan generation, activity tracking, and nutrition logging.

**Current goal**: Marathon 3h30, November 2026.

---

## Project Structure

```
sportai/
├── app/                  # Next.js 16 application (TypeScript)
│   ├── src/
│   │   ├── app/          # App Router pages and API routes
│   │   ├── components/   # UI components
│   │   ├── lib/          # Supabase clients, AI agents, importers
│   │   └── types/        # TypeScript types
│   └── .env.local        # App environment variables (you create this)
├── docker/               # Docker Compose + Supabase self-hosted stack
│   ├── docker-compose.yml
│   ├── .env              # Docker stack secrets (you create this)
│   └── volumes/          # Supabase config (Envoy gateway, DB init, pooler)
│       ├── api/envoy/    # Envoy API gateway config
│       ├── db/           # Postgres init scripts (roles, jwt, _supabase, ...)
│       └── pooler/       # Supavisor pooler config
├── supabase/
│   └── migrations/       # Ordered SQL migration files (001–020)
├── AGENTS.md             # Notes for AI agents working in this repo
└── .kiro/specs/          # Feature specs (requirements, design, tasks)
```

---

## Prerequisites

- [Node.js](https://nodejs.org) v20+ (v22 recommended)
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) — running
- [ngrok](https://ngrok.com) — optional, for mobile testing

---

## 1. Environment Setup

There are two `.env` files to create. Both are already populated with generated secrets — you only need to add your own API keys.

### 1a. Docker stack — `docker/.env`

This file controls the Supabase self-hosted stack (Postgres, Auth, Storage, Studio).

```bash
cp docker/.env.example docker/.env
```

The `.env.example` is pre-filled with generated secrets (Postgres password, JWT secret,
ANON/SERVICE keys, and the various encryption keys the current Supabase stack requires:
`VAULT_ENC_KEY`, `REALTIME_DB_ENC_KEY`, `PG_META_CRYPTO_KEY`, `S3_PROTOCOL_*`).

For a first local run you don't need to change anything — email login works out of the box.
To enable social login later, see [Enabling Google Sign-In](#enabling-google-sign-in).

> **Do not change `POSTGRES_PASSWORD` after the stack has been initialized** without a
> volume reset — see [Troubleshooting](#troubleshooting).

---

### 1b. Next.js app — `app/.env.local`

This file configures the Next.js application.

```bash
cp app/.env.local.example app/.env.local
```

Then open `app/.env.local` and fill in:

```bash
# Required — your OpenAI key (used as system default for AI coaching)
OPENAI_API_KEY=sk-...

# Optional / not yet required — YouTube video search is a planned Phase 4 feature
# and is NOT yet implemented (no code references it). Leave unset until it lands.
YOUTUBE_API_KEY=...         # console.cloud.google.com → YouTube Data API v3

# Optional — USDA FoodData Central (free key). Meal logging looks foods up in the built-in table first;
# with this key, foods the table does not know (English name) fall back to USDA instead of "no nutrition data".
# Without it they stay unmatched and the athlete enters or picks the food. Set it in app/.env.local or the app env_file.
USDA_API_KEY=...            # https://fdc.nal.usda.gov/api-guide.html

# Optional — mem0 for long-term coaching memory
MEM0_API_KEY=...            # https://app.mem0.ai
```

The Supabase URL and API keys in `.env.local` are already set to point at your local Docker stack — no changes needed unless you switch to Supabase managed cloud.

> **Key relationship**: `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` in `app/.env.local`
> must match `ANON_KEY` and `SERVICE_ROLE_KEY` in `docker/.env`.
> They are already in sync — only change them together if you regenerate secrets.

---

## 2. Start the Supabase Stack

```bash
cd docker
docker compose --env-file .env up -d
```

First run pulls ~1.5 GB of images — takes 2–3 minutes. Subsequent starts take ~20 seconds.

First run pulls ~1.5 GB of images — takes 2–3 minutes. Subsequent starts take ~20 seconds.

**Verify everything is healthy:**

```bash
docker compose --env-file .env ps
```

All 11 services should show `healthy`. If `auth`, `rest`, `realtime`, or `storage` show
`Restarting`, see [Troubleshooting](#troubleshooting) — this is almost always a stale
database volume with a mismatched password.

**Services started:**

| Service | URL | Purpose |
|---|---|---|
| Envoy (API gateway) | http://localhost:8000 | Supabase API entry point (replaced Kong) |
| Supabase Studio | http://localhost:8080 | DB browser and admin UI |
| Postgres 17 | localhost:5432 | Database (user: `postgres`) |
| Supavisor | localhost:6543 | Connection pooler (transaction mode) |
| Auth (GoTrue) | internal | OAuth + JWT |
| PostgREST | internal | Auto REST API |
| Storage | internal | File storage |
| Realtime | internal | Websocket subscriptions |
| postgres-meta | internal | Schema introspection for Studio |
| imgproxy | internal | Image transformation |

---

## 3. Run Database Migrations

After the stack is healthy, apply the schema:

```bash
# From the workspace root
cd /path/to/sportai

for f in supabase/migrations/*.sql; do
  echo "→ $f"
  docker exec -i sportai-db psql -U postgres -d postgres < "$f"
done
```

This creates all tables, RLS policies, pgvector indexes, storage buckets, and helper functions.

To re-run a single migration:

```bash
docker exec -i sportai-db psql -U postgres -d postgres < supabase/migrations/005_coaching.sql
```

To open a Postgres shell:

```bash
docker exec -it sportai-db psql -U postgres -d postgres
```

---

## 4. Set the encryption key (one-time, for AI provider API keys)

The `encrypt_api_key`/`decrypt_api_key` functions need a DB-level encryption key.
Set it once after the first migration run (must use the `supabase_admin` role):

```bash
# From workspace root — reads SUPABASE_ENCRYPTION_KEY from app/.env.local
ENC_KEY=$(grep SUPABASE_ENCRYPTION_KEY app/.env.local | cut -d= -f2)
source docker/.env
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" -i sportai-db \
  psql -h 127.0.0.1 -U supabase_admin -d postgres \
  -c "ALTER DATABASE postgres SET app.encryption_key TO '$ENC_KEY';"
```

---

## 5. Start the App

You can run the app **two ways**. Pick one.

### Option A — App on the host (recommended for development)

Fastest hot reload, easiest debugging. The browser and the Next.js server both run on
your host, so both use `http://localhost:8000` to reach Supabase.

```bash
cd app
npm install        # first time only
npm run dev
```

### Option B — App inside Docker

The `app` service is included in the compose stack. In this mode the browser uses
`http://localhost:8000` (baked into the bundle via `NEXT_PUBLIC_SUPABASE_URL`) while the
Next.js server uses the internal `http://api-gw:8000` (via `SUPABASE_INTERNAL_URL`). This
split is handled automatically in `src/lib/supabase/config.ts`.

```bash
cd docker
docker compose --env-file .env up -d --build app
```

> If you change `NEXT_PUBLIC_*` variables, you MUST rebuild the app image
> (`--build`) — these are baked into the browser bundle at build time.

Open [http://localhost:3000](http://localhost:3000).

You'll be redirected to `/login`. On first login you'll be sent through `/onboarding` to
set your profile and goal, then land on `/dashboard`.

The dashboard shows your goal. Use the pencil button to edit it (clear it to remove it). Whenever the
coach or the Plan page saves a new training plan, that plan's goal becomes your current goal.

---

## 6. Mobile Testing with Ngrok

> **Key point**: for a working phone test you must tunnel **two** ports — the app (3000)
> AND Supabase (8000). On the phone, `localhost` means the phone itself, so a single app
> tunnel renders the login page but auth/DB calls fail. Both need public URLs.

### Recommended: use a production build (no HMR WebSocket noise)

The dev server (`npm run dev`) opens a Hot Module Reload WebSocket that Ngrok's free tier
can't proxy — you'll see harmless `wss://.../_next/hmr ... failed` errors in the console.
A production build has no HMR socket, is faster, and behaves like the real deployed app:

```bash
cd app
npm run build
npm start          # serves on :3000, no HMR
```

### One-time: set the ngrok env vars

Free ngrok gives you **one** stable "dev domain". We pin it to the **Supabase** tunnel (port
8000) — the tunnel whose callback URL Google must whitelist. With Supabase on a stable domain
you whitelist Google **once**; the app tunnel can rotate freely (Google doesn't reference it).

Both values live in `docker/.env`:

```bash
# docker/.env
NGROK_AUTHTOKEN=your-token                          # from https://dashboard.ngrok.com
NGROK_SUPABASE_DOMAIN=your-name-1234.ngrok-free.app # claim at dashboard.ngrok.com/domains
```

Then whitelist this callback in Google **once** (it never changes):
```
https://your-name-1234.ngrok-free.app/auth/v1/callback
```

### Start both tunnels

> If ngrok is already running with a single tunnel, **stop it first** (Ctrl-C) — you need
> both ports exposed.

Use the wrapper — it reads the env vars from `docker/.env`, renders `docker/ngrok.yml`, and
starts both tunnels:

```bash
./docker/ngrok-start.sh
```

Or, if you prefer to run ngrok directly with the vars set in your shell:

```bash
export NGROK_AUTHTOKEN=your-token
export NGROK_SUPABASE_DOMAIN=your-name-1234.ngrok-free.app
envsubst < docker/ngrok.yml > /tmp/ngrok.yml && ngrok start --all --config /tmp/ngrok.yml
```

Ngrok exposes the app on a random URL and Supabase on your stable domain.

### Sync the env files automatically

Instead of hand-editing both `.env` files, run the helper — it reads the live tunnel URLs
from ngrok's local API and rewrites `app/.env.local` and `docker/.env` for you:

```bash
./docker/ngrok-sync.sh
```

It backs up both files (`*.bak`), sets all the URLs, and prints the exact Google redirect
URI to whitelist. To revert to localhost later:

```bash
./docker/ngrok-sync.sh --local
```

### Apply the changes

```bash
# Rebuild the app — NEXT_PUBLIC_* vars are baked into the bundle at build time
cd app && npm run build && npm start

# Recreate auth so GoTrue picks up the new SITE_URL / redirect URLs
cd ../docker && docker compose --env-file .env up -d auth
```

### Google whitelisting — once, if you pinned the Supabase domain

If you pinned the free static domain to the Supabase tunnel (recommended, above), you only
whitelist the Google redirect URI **once** — it never changes:
```
https://your-name-1234.ngrok-free.app/auth/v1/callback
```

If you did NOT pin a domain, the Supabase tunnel URL rotates on every restart, so you must
re-add the new `https://<supabase-tunnel>.ngrok-free.app/auth/v1/callback` to your Google
OAuth client **every time**, or Google returns `redirect_uri_mismatch`. The exact URL is
printed by `ngrok-sync.sh`.

> Note: only the **redirect URI** needs whitelisting, not a JavaScript origin — see
> [Redirect URI vs JavaScript origin](#redirect-uri-vs-javascript-origin--which-do-you-need).

### Free-tier notes

- Free ngrok gives **one** stable domain; a paid plan is only needed if you want BOTH tunnels
  stable or a custom domain name. Pinning just Supabase (above) keeps everything free.
- The app tunnel's URL still rotates each restart — that's fine, `ngrok-sync.sh` picks it up
  and Google doesn't care about it.

> The `wss://.../_next/hmr failed` console errors on the dev server are **harmless** — they
> only affect live-reload over the tunnel, not the app. Use `npm start` (prod build) to
> eliminate them entirely.

---

## 7. Regenerating Secrets (optional)

If you need fresh secrets — for example when sharing the project with another developer:

```bash
# New Postgres password
openssl rand -base64 32 | tr -d '=+/' | cut -c1-32

# New JWT secret (min 32 chars)
openssl rand -base64 48 | tr -d '\n'

# Regenerate ANON_KEY and SERVICE_ROLE_KEY after changing JWT_SECRET
# Run from the app directory:
node -e "
const c = require('crypto');
const s = 'YOUR_NEW_JWT_SECRET';
const b = (v) => Buffer.from(v).toString('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,'');
const j = (p) => { const h=b(JSON.stringify({alg:'HS256',typ:'JWT'})), d=b(JSON.stringify(p)), sig=c.createHmac('sha256',s).update(h+'.'+d).digest('base64').replace(/\+/g,'-').replace(/\//g,'_').replace(/=/g,''); return h+'.'+d+'.'+sig; };
console.log('ANON_KEY=' + j({role:'anon',iss:'supabase',iat:1700000000,exp:99999999999}));
console.log('SERVICE_ROLE_KEY=' + j({role:'service_role',iss:'supabase',iat:1700000000,exp:99999999999}));
"
```

After updating secrets, run `docker compose --env-file .env down -v && docker compose --env-file .env up -d` to reset the stack with the new values.

> **Important**: changing `POSTGRES_PASSWORD` on an existing stack **requires** a volume
> reset (`down -v`). Service-role passwords are only seeded on first DB init — see
> [Troubleshooting](#troubleshooting).

---

## Enabling Google Sign-In

**Google is the only login provider.** The login screen shows a single "Continue with Google"
button; email/password and other social providers are intentionally not offered. Google is
disabled in the auth service by default — to enable it:

1. Create OAuth credentials at [console.cloud.google.com/auth/clients](https://console.cloud.google.com/auth/clients)
2. Under **Authorized redirect URIs**, add:
   ```
   http://localhost:8000/auth/v1/callback
   ```
   (and your ngrok equivalent when testing on mobile)
3. In `docker/.env`, set:
   ```bash
   GOOGLE_ENABLED=true
   GOOGLE_CLIENT_ID=your-client-id
   GOOGLE_SECRET=your-client-secret
   ```
4. In `docker/docker-compose.yml`, uncomment the four `GOTRUE_EXTERNAL_GOOGLE_*` lines in the `auth` service
5. Recreate auth (not `restart` — that doesn't reload env, see Troubleshooting):
   ```bash
   cd docker && docker compose --env-file .env up -d auth
   ```

> Only Google is wired. To add another provider later you'd add the matching
> `GOTRUE_EXTERNAL_<PROVIDER>_*` lines to the `auth` service and a button to the login form —
> but that's deliberately out of scope for now.

> **Strava is NOT a login provider.** Strava is a per-user data integration for importing
> activities — see [Connecting Strava](#connecting-strava-import-activities) below.

### Admin portal (`/admin`)

Only emails in `ADMIN_EMAILS` (comma or space separated, exact, case-insensitive, **unset = nobody**) can open it. Everyone
else gets 404 on the page and on `/api/admin/*`. Admins see an "Admin" link in the sidebar, and a link at the
top of Settings on mobile.

- **Global AI keys**: one key per provider, encrypted in `global_ai_keys` (write-only, only the last 4
  characters are shown). Order used on each AI call: the athlete's own key, then the portal key, then the
  `*_API_KEY` environment variable. Each server instance caches portal keys for up to 30 seconds.
- **Module access**: grant or revoke `nutrition` and `routes` per email, including emails that have not
  signed in yet.
- **Login allow-list**: the emails that may sign in, in the `allowed_emails` table. There is no environment
  variable for it any more. **An empty table means everyone with a Google login can sign in**, so add the
  emails (including yours) in the portal or with the SQL in the migration header BEFORE deploying a version
  that no longer reads `ALLOWED_EMAILS`. Admins can always sign in. Removing an email ends that athlete's
  session within 30 seconds.
- **AI usage limits**: a daily cap on AI requests per athlete (UTC day), global or per athlete. It protects
  the global key, so athletes with their own key are never capped. Empty means no limit, 0 blocks AI. Counted:
  coach messages, activity insight, plan generation, replan preview, voice transcription. Not counted: nutrition
  analysis (its own `NUTRITION_ANALYZE_DAILY_CAP`), the weekly cron, the memory backfill. A reached cap answers 429.
  **If the limit cannot be checked** (database error, migration 033 missing) the request goes through and only the
  AI provider's own quota and credit apply. The portal shows that state in red under the limit field. When the
  provider refuses a request (bad key, no credit, rate limit, unknown model, outage) the athlete sees a message
  that says which one and who can fix it (`lib/ai/provider-errors.ts`), in the coach chat, activity insight,
  plan generation and voice transcription.
- **Default models**: per provider, a default model and a model per role (coach, analyst, nutritionist, meal
  photo, habits). They apply to athletes who never saved their own AI settings. Saving the AI settings form is recorded
  (`user_settings.ai_model_chosen`, migration 034), **even when the model saved is the built-in default**, and
  from then on the admin defaults never replace that athlete's model. Typing a model in a role field is recorded
  the same way, a blank field is not. Removing their key and settings (or an admin reset) puts them back on the
  defaults. An athlete's own role override always wins. Settings still shows what the athlete saved, not the admin
  default.
- **Account actions** (per athlete, each asks for a confirmation): disable or enable the account (auth ban,
  no data deleted, an `ADMIN_EMAILS` account cannot be disabled) and reset AI settings (removes the athlete's
  own key, provider and model choices). A disabled athlete is signed out on their next request (page or API).
- **Health** (read-only, no migration): weekly recommendation runs of the last 14 days by status with the
  failed ones (email, attempts, error cut to 200 characters), and the Strava webhook inbox of the last 7 days
  (processed, pending, pending with errors, age of the oldest pending event). Reload the page to refresh.
- Requires migrations `031_admin_portal.sql` (keys, module access), `032_allowed_emails.sql` (allow-list) and
  `033_ai_usage_limits.sql` (limits, also creates `app_settings` used by later portal settings) and
  `034_ai_model_chosen.sql` (records that an athlete chose their model). Without it the portal shows an error on save and the app uses
  the env keys as before and no one has the routes or nutrition modules.

### Module access (routes, nutrition)

Route suggestions and nutrition are only available to athletes an admin enabled in the admin portal
(`feature_access` table, keyed by lowercase email). The old `FEATURE_ROUTES_EMAILS` and
`FEATURE_NUTRITION_EMAILS` variables are no longer read.

| Module | What it covers |
|--------|----------------|
| `routes` | `/routes`, `/api/routes/*`, the coach `suggestRoute` tool |
| `nutrition` | `/nutrition`, `/api/nutrition/*`, dietary preferences, the coach `askNutritionist` tool, the Nutritionist and Meal photo model roles |

- **No grant means off for everyone** (fail closed). This also applies if the table cannot be read. After
  applying migration 031, copy your old lists into the table before deploying (SQL example in the migration
  header), or no one has either module until an admin grants it.
- For an athlete without a grant the pages and API answer 404, links and settings sections are hidden, the
  coach has no such tool, and Settings > AI models lists only the roles that exist for them.
- Turning a module off hides it only. Nothing is deleted: recipes, meal logs, preferences, saved routes
  and per-role model overrides stay in the database and come back when it is granted again.
- The home location (Settings > Location) stays for everyone because the weekly replan weather uses it.
- See [docs/shipping-less-client-code.md](docs/shipping-less-client-code.md) for what reaches the browser.

### Restricting who can sign in (access allow-list)

Google OAuth has no per-user allow-list, so access control is enforced in the app. The list is the
`allowed_emails` table (migration 032), edited in the admin portal (`/admin`, see above). Locally, add your
first email with SQL or through the portal (set `ADMIN_EMAILS` in `app/.env.local` to open it):

```sql
INSERT INTO public.allowed_emails (email, added_by) VALUES ('you@example.com', 'manual') ON CONFLICT DO NOTHING;
```

- Matching is exact and case-insensitive.
- **An empty table disables** the allow-list (anyone with a valid Google login gets in), which is
  convenient for local dev. `ADMIN_EMAILS` can always sign in.
- A rejected sign-in is bounced at the OAuth callback with a clear message, and the
  just-created Supabase user is deleted so no orphan account lingers. Removing someone from the
  list also ends their existing session (re-checked in middleware) on their next request.
- You must restart the app (or rebuild the Docker `app` service) after changing the value.
- This is the near-term approach; a DB-backed `allowed_emails` table (editable without a
  redeploy) is the planned long-term solution.

### Redirect URI vs JavaScript origin — which do you need?

This trips people up. For this app's flow:

| Google OAuth client field | Value | Needed? |
|---|---|---|
| **Authorized redirect URIs** | `http://localhost:8000/auth/v1/callback` | ✅ **Required** |
| **Authorized JavaScript origins** | `http://localhost:3000` | ❌ Not needed |

**Why**: this app uses the **server-side authorization-code flow** — the browser redirects to
Supabase → Supabase redirects to Google → Google redirects back to Supabase's `/auth/v1/callback`.
The browser never calls Google's endpoints directly with JavaScript, so no JS origin is
involved. JavaScript origins are only required for Google's client-side JS SDK (One Tap /
Google button rendered by Google's own script), which this app doesn't use.

Key points:
- The redirect URI is the **Supabase gateway** callback (`:8000/auth/v1/callback`), NOT the
  app's `:3000/api/auth/callback`.
- Use `localhost` consistently everywhere — Google treats `localhost` and `127.0.0.1` as
  different origins, so don't mix them.

---

## Language (English / French)

The interface is available in English and French. Pick the language in **Settings → Preferences**; before you
choose, the app follows your browser language (French if it is French, English otherwise). The setting also sets the
language of the coach's replies and of error messages returned by the app. Content already written (chat history,
plan descriptions, AI notes) keeps the language it was written in.

---

## Connectors: Garmin and COROS (import without Strava)

Athletes link Garmin, COROS or Strava in **Settings > Connectors**. Garmin and COROS need client keys from an
approved partner application; without them the card shows "not set up on this server yet". Setup, env vars,
redirect URIs and the deploy steps are in [docs/connectors.md](docs/connectors.md). Apply migration `036`.

## Connecting Strava (import activities)

Strava is a **data integration**, not a login method. Each athlete connects their own Strava
account from **Settings → Integrations** and can then import activities — via the picker, the
"Import from Strava" button on the Activities page, or by asking the coach in plain language
(e.g. "import my last 3 Strava runs"). Duplicates are skipped automatically.

### 1. Create a Strava API application

1. Go to [strava.com/settings/api](https://www.strava.com/settings/api) and create an app.
2. Set **Authorization Callback Domain** to your **app** host — the domain only, no scheme or
   path:
   - Local: `localhost`
   - Mobile/ngrok: your app tunnel host, e.g. `your-app-1234.ngrok-free.app`
   - Production: your Cloud Run domain, e.g. `sportai-xxxx.run.app`

   > This is the **app** host (port 3000 locally), NOT the Supabase gateway (8000) used for
   > Google login. Strava's callback lands on `/api/integrations/strava/callback` in the app.

3. Copy the **Client ID** and **Client Secret**.

### 2. Add the credentials to the app

Strava is called **server-side by the Next.js app** (not by GoTrue), so the creds go in
`app/.env.local`:

```bash
STRAVA_CLIENT_ID=your-strava-client-id
STRAVA_CLIENT_SECRET=your-strava-client-secret
```

Restart the app (`npm run dev`), or rebuild the Docker `app` service if running in a
container (`docker compose --env-file .env up -d --build app`).

### 3. Apply the migration

The connection table ships in `supabase/migrations/011_strava.sql`:

```bash
docker exec -i sportai-db psql -U postgres -d postgres < supabase/migrations/011_strava.sql
```

Tokens are stored **encrypted** (same pgcrypto key as AI API keys — so the one-time
`app.encryption_key` setup in step 4 of the install must be done, else connect fails with
`app.encryption_key not set`).

### How it works

- **Connect**: Settings → "Connect Strava" → Strava consent → back to Settings. The OAuth
  tokens are encrypted and stored in `strava_connections`; access tokens auto-refresh.
- **Dedup**: each imported activity gets `external_id = strava_<activity.id>`, enforced by the
  `activities UNIQUE (user_id, external_id)` constraint — re-importing is a no-op skip.
- **Import paths** (all share one write path, all skip duplicates):
  - Picker in Settings / "Import from Strava" on the Activities page (choose which to import).
  - Coach chat: "import my last 3 Strava runs" → the `importFromStrava` tool previews then,
    on your confirmation, imports.
- **Disconnect**: Settings → "Disconnect" removes the stored tokens. Already-imported
  activities are kept.

### Strava webhook (automatic import of new activities)

Optional. Strava pushes an event when an athlete creates or updates an activity or
revokes access, and the app imports the activity without anyone pressing a button. It
reuses the manual import (duplicates skipped via `external_id`); the manual import and the
per-day Sync are unchanged.

1. **Apply the migration** (adds the `strava_webhook_events` inbox table, service role only):

   ```bash
   docker exec -i sportai-db psql -U postgres -d postgres < supabase/migrations/020_strava_webhook_events.sql
   ```

2. **Set the env vars** (`app/.env.local`; on Cloud Run see `deploy/gcp/.deploy.env.example`):

   ```bash
   STRAVA_WEBHOOK_VERIFY_TOKEN=any-long-random-string   # secret, mounted from Secret Manager on Cloud Run
   STRAVA_WEBHOOK_SUBSCRIPTION_ID=                       # fill in after step 3; rejects events from other subscriptions (a filter, not authentication)
   ```

   The verify token is a random string you choose; Strava does not issue it. Generate one with
   `openssl rand -hex 32` and do not commit it. Use the same value in `app/.env.local`, in the
   secret, and as `STRAVA_WEBHOOK_VERIFY_TOKEN` when you run `create` in step 3.

   On Cloud Run the token lives in Secret Manager. Running `deploy/gcp/04_deploy_app_cloudrun.sh`
   with `STRAVA_WEBHOOK_VERIFY_TOKEN` exported (and Strava enabled) creates the secret, adds
   the value as a new version and grants the Cloud Run service account
   `roles/secretmanager.secretAccessor` on it. To do it by hand instead:

   ```bash
   printf '%s' "<token>" | gcloud secrets create STRAVA_WEBHOOK_VERIFY_TOKEN --data-file=- --replication-policy=automatic
   # secret already exists:
   printf '%s' "<token>" | gcloud secrets versions add STRAVA_WEBHOOK_VERIFY_TOKEN --data-file=-
   gcloud secrets add-iam-policy-binding STRAVA_WEBHOOK_VERIFY_TOKEN \
     --member="serviceAccount:<PROJECT_NUMBER>-compute@developer.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   ```

   Use `printf '%s'`, not `echo`: a trailing newline in the secret would make the token
   comparison fail. To rotate, add a new secret version, redeploy, then delete and recreate
   the subscription with the new token.

   The subscription id is only known after step 3, so POST events are accepted until you set it;
   that is why a deauthorization is always checked against Strava before a connection is deleted.
   Deploy the app first: Strava calls it during creation, and without the token it answers 403.
   For CI deploys set the GitHub variable `STRAVA_WEBHOOK_ENABLED=true` (the
   `STRAVA_WEBHOOK_VERIFY_TOKEN` secret must exist in Secret Manager) and later
   `STRAVA_WEBHOOK_SUBSCRIPTION_ID`.

3. **Create the subscription.** The callback must be a public HTTPS URL (Cloud Run, or an
   ngrok URL locally). One subscription exists per Strava API app.

   ```bash
   cd app
   node scripts/strava-webhook.mjs create https://YOUR-HOST/api/integrations/strava/webhook
   node scripts/strava-webhook.mjs view
   node scripts/strava-webhook.mjs delete <subscription_id>
   ```

   The same calls with curl:

   ```bash
   curl -X POST https://www.strava.com/api/v3/push_subscriptions \
     -F client_id=$STRAVA_CLIENT_ID -F client_secret=$STRAVA_CLIENT_SECRET \
     -F callback_url=https://YOUR-HOST/api/integrations/strava/webhook \
     -F verify_token=$STRAVA_WEBHOOK_VERIFY_TOKEN
   curl "https://www.strava.com/api/v3/push_subscriptions?client_id=$STRAVA_CLIENT_ID&client_secret=$STRAVA_CLIENT_SECRET"
   curl -X DELETE "https://www.strava.com/api/v3/push_subscriptions/<id>?client_id=$STRAVA_CLIENT_ID&client_secret=$STRAVA_CLIENT_SECRET"
   ```

   `create` returns `{"id": 12345}`; put it in `STRAVA_WEBHOOK_SUBSCRIPTION_ID` and redeploy.

How it behaves: each event is stored first, then imported inside the request (about 1.5 s
budget, Strava needs a 200 within 2 s). Cloud Run gives no CPU after the response, so work
is not deferred; an event that does not finish stays pending and is retried on the next
webhook call (up to 5 failed attempts; a time-budget cut-off does not count). Events for
athletes without a connection (or a connection saved without `athlete_id`) are ignored and
not stored; processed events are purged after 7 days. When an athlete revokes the app on
Strava, the connection is removed like Settings > Disconnect, but only after Strava confirms
the token is revoked (imported activities stay). Limitation: an edit of an already imported
activity is not applied (the import skips existing activities). Not
verified against live Strava.

### Letting more than one athlete connect

Each app user connects their own Strava account independently (tokens are stored per user), so
the app supports many users. But your **Strava API application** has an athlete cap, set in
[strava.com/settings/api](https://www.strava.com/settings/api) — **not** in this codebase:

- New Strava apps start capped at **1 athlete** (just you). A second person connecting sees a
  clear message that the app has hit its Strava athlete limit.
- Raise it to **10 athletes** instantly from the Strava API Settings dashboard (self-serve, no
  review) — enough for a beta group of friends/family.
- Beyond 10 (up to 9,999) you must submit the app for Strava's review. Note Strava won't
  approve apps that feed athlete data to third-party AI tools, so the coach only ever reads
  your already-imported activities, never raw Strava data.
- A Strava subscription is required for API access.

The whole app shares one Strava rate limit (200 requests / 15 min, 2,000 / day). Imports are
batched and back off automatically if the limit is hit — if you see "rate limit reached", wait
a few minutes and import the rest.

---

## Suggested routes (ORS)

The **Routes** page (and the coach's `suggestRoute` tool) propose round-trip running routes for
a target distance and terrain (flatter vs hillier), with an elevation profile and a map. They
are powered by [OpenRouteService](https://openrouteservice.org).

1. Create a free account and generate a token at
   [openrouteservice.org/dev/#/signup](https://openrouteservice.org/dev/#/signup).
2. Add it to `app/.env.local` (it's a **server-only** secret — never exposed to the browser,
   never under a `NEXT_PUBLIC_` name):
   ```bash
   ORS_API_KEY=your-openrouteservice-api-key
   # Optional, defaults to the public API:
   # ORS_BASE_URL=https://api.heigit.org/openrouteservice
   ```
3. Restart the app (host: restart `npm run dev`). If you run the app **inside Docker**, the
   `app` service already passes `ORS_API_KEY`/`ORS_BASE_URL` through from `app/.env.local`, but
   remember a new dependency like `maplibre-gl` must also be installed in the container (see the
   [`Module not found`](#module-not-found-cant-resolve-package) troubleshooting entry).

**Quota and retention.** The free ORS tier has daily limits. The app logs `[ors-quota] low ...` when the
remaining quota falls to `ORS_QUOTA_WARN_PCT` percent (default 10) and `[ors-quota] exhausted ...` on a 429; see
[`deploy/gcp/CI_DEPLOY.md`](deploy/gcp/CI_DEPLOY.md#ors-quota-alert) for a Cloud Logging alert. A self-hosted ORS
only needs `ORS_BASE_URL` (it sends no quota headers, so nothing is logged). Old cached routes can be pruned with
`SELECT public.prune_suggested_routes();` (migration `015`, applied manually; keeps routes attached to a plan).

**Chat sessions.** The AI Coach supports several chats: use **Chats** to switch or delete one and **New chat** to
start another. Deleting asks whether to keep a short summary so the coach remembers the key points; kept summaries are
listed under **Kept notes**, where you can edit or delete them. This needs migration `018_coach_sessions.sql`, applied
manually before deploying: `docker exec -i sportai-db psql -U postgres -d postgres < supabase/migrations/018_coach_sessions.sql`.
If chats fail to load after an upgrade, the migration is the first thing to check.
Coach retrieval is per chat: a new chat starts clean and only recalls its own messages, activity notes and Kept notes. Turn on "Use other chats as memory" in the Chats panel to let a chat also recall your other chats.
This needs migration `019_coach_retrieval.sql` (also manual; apply without `psql -1` because it builds an index concurrently).

Set a **home location** in Settings → Location to use as the default route start. You can also
pick "My location" (uses the browser's geolocation) or type a place on the Routes page.

---

## Troubleshooting

### `auth` / `rest` / `storage` containers stuck `Restarting`, or Envoy returns "no healthy upstream"

**Symptom**: `docker compose ps` shows services restarting. Logs show:
```
password authentication failed for user "supabase_auth_admin" (SQLSTATE 28P01)
```

**Cause**: Supabase seeds service-role passwords (`supabase_auth_admin`, `authenticator`,
`supabase_storage_admin`, etc.) from `POSTGRES_PASSWORD` **only on the first database
initialization**. If the `db-data` volume was created with a different password, every
dependent service fails to authenticate.

**Fix** (wipes local DB data — safe for dev):
```bash
cd docker
docker compose --env-file .env down -v   # -v removes the stale volume
docker compose --env-file .env up -d
# then re-run migrations (step 3) and re-set the encryption key (step 4)
```

---

### Saving an AI key fails

The settings page shows the server's message, and the server logs `[settings/ai] ... {code, pg, message}` (never the key). Match the `code` to the cause:

| code | cause | fix |
|---|---|---|
| `key_rejected` (400) | OpenRouter refused the key | paste a valid key |
| `db_migration_missing` (500) | migration 025 not applied, the `ai_provider` CHECK rejects `openrouter` | apply `supabase/migrations/025_openrouter_provider.sql` |
| `encryption_unavailable` / `encryption_failed` (500) | `app.encryption_key` unset, `encrypt_api_key` missing or not granted | see section 4 and `012_fix_crypto_search_path.sql` |
| `db_permission`, `db_schema`, `db_error` (500) | missing grant, missing column, other database error | check the log line |
| `settings_row_missing` (404) | no `user_settings` row for the user (PUT only; DELETE treats it as already removed) | insert it (the signup trigger from 007 creates it) |

If OpenRouter cannot be reached the key is still saved and the page says it could not be verified.

Diagnosis on the VM `sportai-supabase` (zone `europe-west1-b`), from `~/sportai/docker`:

```bash
# 1. constraint: expect ai_provider IN (... 'openrouter')
docker exec -i sportai-db psql -U postgres -d postgres -c "select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid='public.user_settings'::regclass and contype='c';"
# 2. function and grant
docker exec -i sportai-db psql -U postgres -d postgres -c "\df+ public.encrypt_api_key"
docker exec -i sportai-db psql -U postgres -d postgres -c "select has_function_privilege('service_role','public.encrypt_api_key(text)','execute');"
# 3. database-level GUC (db_guc should be 1), then a functional test in a rolled back transaction
docker exec -i sportai-db psql -U postgres -d postgres -c "select (select count(*) from pg_db_role_setting s join pg_database d on d.oid=s.setdatabase where d.datname='postgres' and s.setconfig::text like '%app.encryption_key%') as db_guc;"
docker exec -i sportai-db psql -U postgres -d postgres -c "begin; set local role service_role; select length(public.encrypt_api_key('test-not-a-real-key')); rollback;"
# 4. rows
docker exec -i sportai-db psql -U postgres -d postgres -c "select count(*) from public.user_settings;"
docker exec -i sportai-db psql -U postgres -d postgres -c "select count(*) from auth.users u where not exists (select 1 from public.user_settings s where s.user_id=u.id);"
# 5. migration state, if the table exists
docker exec -i sportai-db psql -U postgres -d postgres -c "select * from schema_migrations order by 1 desc limit 5;"
# 6. app logs
docker logs <app container> 2>&1 | grep 'settings/ai'
```

### Browser shows "This site can't be reached — check if there is a typo in api-gw"

**Cause**: A `NEXT_PUBLIC_SUPABASE_URL` pointing at the Docker-internal hostname
`api-gw` leaked into the browser bundle. The browser runs on your host and can't resolve
Docker network hostnames.

**Fix**: `NEXT_PUBLIC_SUPABASE_URL` must be `http://localhost:8000` (host-reachable).
Server-side code uses `SUPABASE_INTERNAL_URL=http://api-gw:8000` separately. If you edited
these, rebuild the app image so the corrected value is baked in:
```bash
cd docker && docker compose --env-file .env up -d --build app
```

---

### Envoy 400 on `/auth/v1/authorize?provider=google`

Auth is running but Google OAuth isn't enabled. See [Enabling Google Sign-In](#enabling-google-sign-in).

---

### `{"error_code":"validation_failed","msg":"Unsupported provider: provider is not enabled"}`

**Cause**: The credentials are in `docker/.env` and the `GOTRUE_EXTERNAL_GOOGLE_*` lines are
uncommented in `docker-compose.yml`, but the `auth` container was created **before** those
changes. `docker compose restart` reuses the existing container and does NOT reload
environment variables.

**Fix**: recreate the container (not restart):
```bash
cd docker && docker compose --env-file .env up -d auth
```
Verify the vars are actually present:
```bash
docker exec sportai-auth env | grep -i GOOGLE   # should list all 4 GOTRUE_EXTERNAL_GOOGLE_*
```
A working authorize endpoint returns `HTTP 302` redirecting to `accounts.google.com`.

> **General rule**: `restart` never reloads env or compose config — always use
> `up -d <service>` after editing `.env` or `docker-compose.yml`.

---

### Google returns `redirect_uri_mismatch`

The OAuth flow sends `redirect_uri=http://localhost:8000/auth/v1/callback` (the GoTrue
callback, NOT the app callback). This exact URI must be registered as an authorized redirect
URI in your Google OAuth client at [console.cloud.google.com](https://console.cloud.google.com/apis/credentials).
Note it's the `:8000/auth/v1/callback` gateway URL, not `:3000/api/auth/callback`.

---

### `auth_callback_failed` / `pkce_code_verifier_not_found` after Google login

**Cause**: The browser client (uses `localhost:8000`) and the server client (uses
`api-gw:8000` inside Docker) derived **different** auth cookie names, so the PKCE code
verifier written by the browser couldn't be found by the server callback.

**Fix**: all Supabase clients pin the same `storageKey` (`SUPABASE_STORAGE_KEY` in
`app/src/lib/supabase/config.ts`) and `flowType: 'pkce'`. If you change the storage key,
**clear existing `sb-*` cookies** in your browser (DevTools → Application → Cookies →
delete all for `localhost`) and retry, or stale cookies under the old key interfere.

---

### After login, the app redirects to `localhost:3000` instead of the ngrok URL

**Cause**: Server-side redirects were built from `request.url`'s origin, which behind a proxy
is the internal address (`localhost:3000`) the Next.js server received the request on — not
the public ngrok host.

**Fix**: auth redirects now resolve the public origin from the `x-forwarded-host` /
`x-forwarded-proto` headers (falling back to `NEXT_PUBLIC_APP_URL`). Handled in
`app/src/app/api/auth/callback/route.ts` and `app/src/lib/supabase/middleware.ts`. No config
needed — ngrok sets the forwarded headers automatically.

---

### File upload fails on mobile with "Failed to fetch" (works on desktop)

**Cause**: On Android Chrome, a file picked from Downloads/Drive/Recent can have its OS handle
revoked before `fetch` reads the body — so `fetch` throws "Failed to fetch" before sending
anything. Not a tunnel/network issue; often only affects some files.

**Fix**: `ActivityUploader` reads each picked file into an in-memory Blob immediately at
selection (shows "Reading…"), then uploads that — independent of the OS handle. Already
handled; no action needed. If a file can't be read it shows "Could not read file — re-pick it".

---

### A feature works on localhost but fails through the ngrok URL (e.g. upload on mobile)

**Cause**: ngrok's free tier serves a browser interstitial warning page for requests without
the `ngrok-skip-browser-warning` header. Page navigations pass it after a one-time
click-through, but `fetch()` calls (upload, chat, delete) don't — so they receive HTML
instead of JSON. Only happens via ngrok, never on localhost. Note: adding the header in
`ngrok.yml` does NOT help — ngrok decides the interstitial at its edge before the agent runs,
and Traffic Policy add-header is blocked on free accounts. The header must come from the browser.

**Fix**: `ngrok-sync.sh` sets `NEXT_PUBLIC_TUNNEL_MODE=ngrok`, which makes `app/src/lib/http.ts`
(`http()`) and the browser Supabase client add the header — **only in tunnel mode**, so
production traffic is unaffected. Rebuild the app after syncing. New client→API calls should
use `http()` instead of raw `fetch`.

> Cleaner long-term: a custom domain on ngrok (paid) or Cloudflare Tunnel (free) have no
> interstitial and require no app-side workaround at all.

---

### `Module not found: Can't resolve '<package>'` after adding a dependency

**Cause**: When the app runs in Docker, the `app` service mounts an anonymous volume at
`/app/node_modules` (separate from the host's `node_modules`). A host-side `npm install`
doesn't reach it, so newly added packages are missing inside the container.

**Fix**: install inside the container and restart:
```bash
docker exec sportai-app npm install
cd docker && docker compose --env-file .env restart app
```
If you run the app on the host (`npm run dev`) instead, a normal `npm install` is enough.

---

### `403 Forbidden` on `/_next/static/*` chunks through ngrok

**Cause**: Next.js blocks cross-origin requests to its `/_next/*` dev resources by default.
The ngrok host is a different origin than `localhost`, so the JS chunks 403 and the app
shell fails to load. The dev log shows "Blocked cross-origin request to Next.js dev resource".

**Fix**: `app/next.config.ts` allows `*.ngrok-free.app` (and `.ngrok.app`/`.ngrok.io`) in
`allowedDevOrigins`, and `ngrok-sync.sh` also writes the exact host to
`NEXT_ALLOWED_DEV_ORIGINS` in `app/.env.local`. **Restart the dev server** after syncing:
```bash
cd docker && docker compose --env-file .env restart app   # or restart `npm run dev`
```
This only affects the dev server. A production build (`npm run build && npm start`) has no
such guard — another reason to use `npm start` for mobile testing.

---

### OAuth completes at Google but you land back on `/login?redirectTo=%2Fapi%2Fauth%2Fcallback`

**Cause**: The auth middleware treated the OAuth callback route as protected. The callback
runs before the session exists (it's what creates the session), so middleware bounced it to
login and the code exchange never ran.

**Fix**: `/api/auth/*` must be in the middleware public-routes list. Static assets
(`/manifest.json`, icons) should also be skipped or they get redirected too. This is handled
in `app/src/lib/supabase/middleware.ts`. Restart the app after changing it:
```bash
cd docker && docker compose --env-file .env restart app
```

> Note: the middleware entry file is `app/src/proxy.ts` (Next.js 16 renamed `middleware.ts`
> → `proxy.ts`). The core logic still lives in `lib/supabase/middleware.ts`.

---

### Supavisor (`sportai-pooler`) restarting with "EVAL expects an expression as argument"

**Cause**: The `pooler.exs` config file isn't mounted into the container.

**Fix**: Ensure `docker-compose.yml` mounts it in the `supavisor` service:
```yaml
volumes:
  - ./volumes/pooler/pooler.exs:/etc/pooler/pooler.exs:ro
```
Then `docker compose --env-file .env up -d supavisor`. Note: Supavisor is not required
for the app or OAuth — it's the transaction pooler on port 6543.

---

### `permission denied to set parameter "app.encryption_key"`

**Cause**: The `postgres` user in the Supabase image can't set database-level parameters.

**Fix**: Use the `supabase_admin` role over TCP (see step 4).

---

### `NEXT_PUBLIC_*` changes not taking effect

These are compiled into the browser bundle at build time. A running dev server picks up
changes on restart; a Docker `app` container needs `--build`. Never expect a `NEXT_PUBLIC_*`
change to apply without a restart/rebuild.

---

### OAuth works locally but breaks after Ngrok restart

Free Ngrok URLs rotate on restart. Either use a stable Ngrok domain (paid/reserved) or
update `SITE_URL` + `ADDITIONAL_REDIRECT_URLS` in `docker/.env`, the OAuth provider's
redirect URI, and `NEXT_PUBLIC_APP_URL` every time, then `restart auth`.

---

### Suggesting a route fails / the coach says routes aren't configured

**Cause**: `ORS_API_KEY` is missing or invalid. The ORS layer maps an auth failure to a
server error telling you the owner must set the key (it never leaks the key to the client).

**Fix**: get a free key at
[openrouteservice.org/dev/#/signup](https://openrouteservice.org/dev/#/signup), set
`ORS_API_KEY` in `app/.env.local`, and restart the app (Docker `app` needs a recreate to pick
up a new env var — `up -d`, not `restart`). See [Suggested routes (ORS)](#suggested-routes-ors).

---

## Common Commands

```bash
# ── Docker stack ──────────────────────────────────────────────
cd docker

# Start
docker compose --env-file .env up -d

# Stop (preserves data)
docker compose --env-file .env down

# Stop and wipe all data (full reset)
docker compose --env-file .env down -v

# View logs (all services)
docker compose --env-file .env logs -f

# View logs (specific service)
docker compose --env-file .env logs -f auth
docker compose --env-file .env logs -f app
docker compose --env-file .env logs -f db

# Restart a single service
docker compose --env-file .env restart auth

# ── App ───────────────────────────────────────────────────────
cd app

npm run dev          # development server (hot reload)
npm run build        # production build
npm run lint         # ESLint

# ── Database ──────────────────────────────────────────────────

# Run all migrations
for f in ../supabase/migrations/*.sql; do
  docker exec -i sportai-db psql -U postgres -d postgres < "$f"
done

# Open Postgres shell
docker exec -it sportai-db psql -U postgres -d postgres

# Regenerate TypeScript types from live schema
npx supabase gen types typescript \
  --db-url postgresql://postgres:YOUR_POSTGRES_PASSWORD@localhost:5432/postgres \
  > app/src/types/database.ts
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 16 (App Router) + Tailwind CSS + shadcn/ui |
| AI Framework | Mastra AI (agents, tools, workflows) |
| MCP Servers | Supabase MCP, Fetch MCP, mem0 Memory MCP |
| Auth | Supabase Auth (Google, Apple, Facebook, Strava OAuth) |
| Database | Supabase Postgres + pgvector |
| Storage | Supabase Storage |
| Voice | Web Speech API + OpenAI Whisper |
| Activity parsing | fit-file-parser (.FIT), gpxparser (.GPX), custom (.TCX) |
| Charts | Recharts |
| Maps | MapLibre GL (OSM raster basemap; SVG track fallback without WebGL2) |
| Dev infra | Docker Compose + Ngrok |
| Prod hosting | Vercel + Supabase managed |

---

## Implementation Phases

| Phase | Focus | Status |
|---|---|---|
| 1 | Auth, activity upload (.FIT/.GPX/.TCX), dashboard | Complete |
| 2 | AI coaching chat, voice interface, RAG memory | Agents wired |
| 3 | Training plan, readiness score, fatigue adaptation | Spec ready |
| 4 | Nutrition photo logging, YouTube video search | Spec ready |
| 5 | PWA, data visualisation, polish | Spec ready |
| 6 | Strava/Garmin API, AI gateway, SaaS billing | Post-marathon |

See full spec: `.kiro/specs/sportai-coaching-app/`

## Nutrition (recipes matched to the training day)

The Nutrition page classifies today (rest, easy, quality, long or strength) from your planned sessions and shows a fuel timeline (before, during, after, main meal), macro rings against the daily target, and one recipe per slot with a "why this" line. Tap a recipe for ingredients, steps and macros. The heart likes a recipe (saved at once, undone if the request fails); liked recipes appear in the Favorites tab and are recommended more often on similar days. Diet, allergies (never recommended), dislikes and cuisines are set in **Settings > Dietary preferences**. The coach can also suggest recipes through the `askNutritionist` tool. Each card has a **Skip** button: the recipe is marked skipped for today (a replacement is picked) and ranked lower on later days. The "why this" line is shown in English or French.

**Recipe images:** each recipe gets one AI-generated picture (top-down food photo), created in the background the first time it is shown, stored in the private `recipe-images` bucket and shared by all users. The gradient and emoji placeholder shows until it is ready. The image uses your own OpenAI (`gpt-image-1`) or Google (`gemini-2.5-flash-image`) key. With an Anthropic or Mistral key, or no key, it falls back to a system key, and without one the placeholder stays. Optional env vars (server only): `OPENAI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` (system fallback), `NUTRITION_IMAGE_DAILY_CAP` (generations per user per UTC day, default 10), `NUTRITION_IMAGES_DISABLED=1` (turn generation off).

**Manual migration step:** the recipes schema and 32 seed recipes are in `supabase/migrations/021_recipes.sql`. Apply it once on each database:

```bash
docker exec -i sportai-db psql -U postgres -d postgres < supabase/migrations/021_recipes.sql
```

Phase 2 (recipe images) adds `supabase/migrations/022_recipe_images.sql` (storage bucket, read policy, generation log). Apply it the same way; it is re-runnable:

```bash
docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/migrations/022_recipe_images.sql
```

## Run analysis (in the coach chat)

There is one chat, with the coach. When a question needs a recorded run measured in detail, the coach asks a run data analyst sub-agent and shows its tables in the chat. The analyst reports exact numbers from your data; it does not coach or plan.

- "What were my 4 fastest 100 m?": the set of 4 non-overlapping 100 m windows with the lowest total time, each exactly 100 m.
- "Break down my 2x4x100m": one row per rep and per rest, grouped by set, with time, pace, heart rate and the rest duration between reps.
- "Pace and heart rate every 100 m": a segment table (up to 120 rows).
- "Splits of my last run": the laps recorded by the watch or Strava when they exist (not recomputed), else values derived from the GPS track, labelled as derived.
- "Compare my last 3 runs, best km" / "compare my laps": 2 to 6 runs side by side, either the fastest stretch of one length in each run (with the gap to the fastest run) or lap by lap. Laps are only compared when every run has recorded laps of the same length (1 km laps against mile laps are refused). A run that is too short or has no GPS is listed with the reason, never skipped silently. 
- "My fastest laps under 5 min/km": only the laps at that pace or faster are shown (5:00 included), all of them; if fewer match than you asked, the table says so and does not add slower laps. Laps are numbered 1 to N in the order they were run.
- "Compare the recorded laps of today's run with the same segments from last Sunday": each recorded lap of today is found on Sunday's GPS track where Sunday ran the same road (within 25 m of the lap start and end points, same direction, staying within 30 m of the lap path), so the runs may start in different places. A stretch Sunday did not run shows a dash; a loop run twice shows both passes. You can compare only some laps ("laps 1 and 3", "the laps under 5:00 /km"). Say "same distances from the start" to measure by distance instead. A run without recorded laps is never refused: its times are computed from its own GPS track on the other run's laps, and the table says so. The table shows the recorded pace, the measured pace and the gap (plus means slower). If several runs have laps of different lengths, the coach asks which run's laps to use.
- Comparisons are drawn as a chart first: toggle each run on or off (one always stays on), switch between bars and curves, and zoom on an area by dragging the brush below the chart (shown from 4 categories; "Show all" resets). The Table button shows the exact numbers. If a chart cannot be built, the table is shown instead.
- Full screen: the expand button on a chart or table opens it over the whole window, kept in landscape. Where the browser allows it, it goes full screen and locks landscape; on iPhone (which allows neither) a portrait phone shows the content turned sideways, and turning the phone drops the rotation. Close with the X button or Escape. Tables scroll both ways with the header row and first column kept in view.
- When the question is unclear (which runs, which length, laps or fixed lengths) the coach asks you. When something cannot be found or analysed it says "I could not find / analyse" and why; it does not substitute another run, another length or an estimate.
- "My 3 fastest laps" / "my slowest lap": the laps are selected by pace by the app, not by the model, and shown in lap (chronological) order. Say "sorted from fastest to slowest" (or "slowest first") to get them sorted by pace. Rank (position by pace in the whole run) and the watch's lap number are separate columns; a short last lap (under 90% of the usual lap) is left out of the ranking and the table says so.

Finding the run: describe it ("my marathon", "my 10 km run", "my 45 minute run", "the run last Tuesday morning", a word from its name). One matching run is used directly. If several runs are about that size (for example 9.5 km and 10.5 km for "my 10 km"), you get a numbered list, latest first, and choose by number or date. If the two latest are about the same size, the latest is used and its real distance is stated. If nothing is close, the closest runs are listed and none is picked. Several runs on one date or at one time of day are always listed.

A run "matches" within the first margin and is offered within the second (values from `app/src/lib/ai/analyst/search-margins.ts`):

| Asked distance | Matches within | Offered within | Example |
|---|---|---|---|
| up to 3 km | 0.1 km | 0.3 km | |
| up to 7 km | 0.15 km | 0.4 km | 5 km: 4.85 to 5.15, offered 4.6 to 5.4 |
| up to 12 km | 0.25 km | 0.7 km | 10 km: 9.75 to 10.25, offered 9.3 to 10.7 |
| up to 25 km | 0.4 km | 1.2 km | half marathon: 20.7 to 21.5 |
| up to 35 km | 0.7 km | 2 km | |
| up to 60 km | 1 km | 3 km | marathon: 41.2 to 43.2, offered 39.2 to 45.2 |
| over 60 km | 2 km | 6 km | |

| Asked duration | Matches within | Offered within |
|---|---|---|
| up to 20 min | 1 min | 3 min |
| up to 45 min | 2 min | 5 min |
| up to 90 min | 3 min | 10 min |
| up to 180 min | 5 min | 15 min |
| over 180 min | 8 min | 25 min |

Named races (5k, 10k, 15k, 10 miles, half marathon, marathon, 50k) use their official distance. Time of day: morning 5 to 12 h, afternoon 12 to 17 h, evening 17 to 22 h, night 22 to 5 h (local time); start time matches within 60 minutes.

Laps are stored when a file is uploaded (.fit, .tcx) or Strava is synced (one extra Strava request per run). Runs imported before this have no stored laps; re-import them to get laps. Runs without GPS fall back to the pace stream; runs with neither cannot be measured and the analyst says so.

## Plan form inputs

The Plan page form takes structured inputs, so nothing is parsed out of free text:

- **Race distance** (5 km, 10 km, half, marathon, other 3 to 100 km), **Race date** and an optional **Target time** (h / min / sec). The race date is always scheduled, even on a Sunday or an unticked weekday.
- **Adjust limits**: peak weekly km, longest run km and taper days. Empty means use the suggestion for the distance; values are clamped to 0.4x to 1.3x of it.
- **Goal** and **Other constraints** are context for the coach and do not set numbers.

| Distance | Peak weekly km | Longest run km | Taper days |
|---|---|---|---|
| 5 km | 50 | 14 | 5 |
| 10 km | 55 | 18 | 8 |
| Half marathon | 70 | 22 | 12 |
| Marathon | 100 | 32 | 18 |
| Ultra (other, over 42.2 km) | 110 | 40 | 18 |

These are rules of thumb pending coach review. Tune them in `DISTANCE_PROFILES` in `app/src/lib/plan/race-goal.ts`.

## Completed activities on the plan calendar

Activities you logged that are not linked to a planned session show on their day as a green "Completed" card with distance, time and a link to the activity, above that day's planned sessions. Each day up to today has a Sync button that imports that day's Strava activities (when Strava is connected). The cards are read-only; no database change is involved.

## Activities list: Load more

The Activities page shows the 20 most recent activities and a **Load more** button that fetches the next 20 (`GET /api/activities?cursor=...&limit=20`). The sport filter is applied by the server, so a filtered list also pages through all matching activities. When there is nothing left the page says "No more activities"; a failed load shows a message and a **Try again** button. The cursor is opaque (`started_at` + `id` of the last row), so activities that share a start time are never skipped or repeated. No database change is involved.

## Completion ring on completed sessions

A planned session linked to an activity shows a circular indicator with the percentage of the plan achieved (for example 7 km done of a planned 10 km is 70%). Distance is compared first, duration if there is no distance target. Above 100% the ring stays full and the number keeps going (110%). Colours: amber under 50%, blue 50-89%, green 90-110%, purple above 110%. Sessions with nothing to compare keep the "Done" badge.

## AI provider and your own API key

Settings > AI provider lets each athlete choose OpenAI, Anthropic, Google, Mistral or an AI gateway such as [OpenRouter](https://openrouter.ai/keys), set the model (OpenRouter ids look like `mistralai/mistral-small-2603`; default model `mistralai/mistral-small-2603`) and save their own API key. The key is stored encrypted (pgcrypto, `app.encryption_key`), is never returned to the browser (only the last 4 characters) and is only sent to the chosen provider. Removing it falls back to the app default. Switching provider while a key is saved needs a new key for the new provider: otherwise the save is refused (HTTP 409), nothing changes and the current key is kept; use Remove key first to go back to the app default. Without a saved key you can switch freely and the system key of that provider is used (OpenAI falls back to the system `OPENAI_API_KEY`). Optional `OPENROUTER_API_KEY` is a system fallback; a user key takes precedence. Memory embeddings use OpenAI only (the user's key only when their provider is OpenAI, else the system `OPENAI_API_KEY`, else skipped). Saving a new OpenRouter key first asks OpenRouter whether it accepts it (a refused key is not saved; if OpenRouter is unreachable the key is saved and flagged as not verified). Save failures show a specific message, see Troubleshooting, "Saving an AI key fails". Requires migration `025_openrouter_provider.sql` (manual, see AGENTS.md 111).

Settings > "AI models by role" adds an optional model for Coach, Analyst, Nutritionist and Meal photo analysis (empty means the default model; same provider and key; the meal model must accept images). Requires migration `026_ai_model_per_role.sql` (manual, see AGENTS.md 113).

#### Model suggestions and recommendations per usage (OpenRouter)

The default is `mistralai/mistral-small-2603`; the previous default `openai/gpt-4o-mini` is still in the list and a saved choice of it keeps working (no row is migrated). Ids, prices and capabilities below were checked on 2026-12-20 against the [models.dev](https://github.com/anomalyco/models.dev) mirror of OpenRouter's catalogue (`providers/openrouter/models/<vendor>/<model>.toml`), **not on openrouter.ai: it could not be reached from the sandbox, so live prices are unverified, and so are the ids themselves (`mistral-small-2603`, `qwen3.8-flash`, `glm-5.3-flash`, `kimi-k2.6`). Run the curl check below before release: a wrong default breaks AI calls for new OpenRouter users even though saving works**. For comparison, `openai/gpt-4o-mini` is 0.15 / 0.60 in the mirror, the same as the OpenRouter page the athlete looked at, and the default costs the same. Prices are USD per 1M tokens and change often. Check the live data before relying on a model:

```bash
curl -s https://openrouter.ai/api/v1/models | jq '.data[] | select(.id=="mistralai/mistral-small-2603") | {id, context_length, prompt: .pricing.prompt, completion: .pricing.completion, input: .architecture.input_modalities, params: .supported_parameters}'
```

`pricing.*` is USD per token. Require `tools` (agents) and `response_format` or `structured_outputs` (JSON features) in `supported_parameters`, and `image` in `input_modalities` for meal photos.

| Model id | Input / output | Photos | Notes |
| --- | --- | --- | --- |
| `mistralai/mistral-small-2603` (default) | 0.15 / 0.60 | yes | tools, structured output, 262K context |
| `openai/gpt-5.4-nano` | 0.20 / 1.25 | yes | |
| `openai/gpt-5-mini` | 0.25 / 2 | yes | |
| `google/gemini-3.1-flash-lite` | 0.25 / 1.5 | yes | |
| `google/gemini-3.5-flash-lite` | 0.30 / 2.5 | yes | |
| `qwen/qwen3.8-flash` | 0.15 / 0.47 | yes | open-weight |
| `z-ai/glm-5.3-flash` | 0.042 / 0.184 | yes | open-weight |
| `deepseek/deepseek-v4-flash` | 0.09 / 0.18 | no | open-weight |
| `openai/gpt-oss-120b` | 0.037 / 0.17 | no | open-weight |
| `qwen/qwen3-vl-235b-a22b-instruct` | 0.21 / 1.9 | yes | open-weight |
| `meta-llama/llama-4-maverick` | 0.35 / 1 | yes | open-weight |
| `moonshotai/kimi-k2.6` | 0.65 / 3.41 | yes | open-weight |
| `anthropic/claude-haiku-4.5` | 1 / 5 | yes | |
| `openai/gpt-5.4-mini` | 0.75 / 4.5 | yes | |
| `openai/gpt-4o-mini` | 0.15 / 0.60 | yes | older, still works |

All rows list structured output in the mirror; image input comes from the base model file for the models whose OpenRouter file has no modalities. Tool calling was read for the default only (not verified for the others). Models of the GPT-5 family and several others are reasoning models and may spend extra output tokens on thinking, which raises the real cost per answer; whether the default avoids this by default was not verified.

| Usage (code) | Needs | Suggested | Caveats |
| --- | --- | --- | --- |
| Coach chat (`agents/coach.ts`) | streaming, reliable tool calling, long context | `anthropic/claude-haiku-4.5`, `openai/gpt-5.4-mini`, `moonshotai/kimi-k2.6` | Many tools with strict schemas: weaker models skip or mis-fill tool calls. Test with your own questions. |
| Run analyst (`agents/analyst.ts`) | tool calling, long tool outputs | `openai/gpt-5.4-mini`, `moonshotai/kimi-k2.6`, `openai/gpt-oss-120b` | Tables come from tool results, so wrong prose is the main risk, not wrong numbers. |
| Nutritionist (`agents/nutrition.ts`) | tools, short answers | `mistralai/mistral-small-2603` (default), `openai/gpt-5.4-nano` | Cards are deterministic; the model only writes a note. Cheapest place to try cheaper models. |
| Plan generation (`workflows/generate-plan.ts`) | structured JSON (`generateObject`), long output | `openai/gpt-5.4-mini`, `anthropic/claude-haiku-4.5` | Invalid JSON fails the generation. Pick a model whose provider lists `structured_outputs`. |
| Parse activity, summaries, recipe translation (`parse-activity.ts`, `chat-sessions/summarize.ts`, `translations-server.ts`) | JSON or plain text, short | `mistralai/mistral-small-2603`, `google/gemini-3.1-flash-lite`, `deepseek/deepseek-v4-flash` | Low risk, best candidates for savings. |
| Meal photo (`nutrition/meal-analysis.ts`) | vision + JSON | `mistralai/mistral-small-2603`, `google/gemini-3.1-flash-lite`, `qwen/qwen3.8-flash` | Photos are only accepted when `modelSupportsVision` allows the id (`-vl` models, Llama 4, Gemma 3, Mistral Small, Qwen 3.5+, GLM flash and `v`, Kimi K2.5+, Gemini, GPT-4o/5, Claude). Text-only models answer "no vision". |

The usage recommendations are judgement, not benchmarks. Not routable through OpenRouter in this app: memory embeddings (OpenAI only), recipe image generation (OpenAI or Google) and Whisper voice. They keep using the system keys. A suggestion in the settings list is not an endorsement: it only means the id existed in the mirror when written.

## End-to-end / screenshot tests (Playwright)

Purpose: catch layout bugs (horizontal overflow, displaced bottom nav) that otherwise only show on a real phone.
Specs live in `app/e2e/`, config in `app/playwright.config.ts`. Vitest only picks up `src/**/*.test.ts`; Playwright only `e2e/**/*.spec.ts`.

```bash
cd app
npm run e2e:install        # once: downloads Chromium (needs internet)
npm run e2e                # starts stub Supabase (:54321) + `next dev` (:3100), runs all projects
npx playwright test --project=mobile-360x800 -g activities   # one page / one viewport
```

Screenshots land in `app/e2e-screenshots/<project>/<page>.png` (viewport) and `<page>-full.png` (full page); projects are
`mobile-360x800`, `mobile-390x844`, `desktop-1280x800`. Each page spec also asserts no horizontal overflow
(`scrollWidth <= viewport width`) and that the mobile bottom nav is visible and pinned (hidden on desktop).
Set `PW_CHROMIUM_PATH=/path/to/chromium` to use an existing browser instead of the downloaded one.
PRs with UI changes include committed viewport screenshots under `docs/pr-screenshots/<feature>/` (not the gitignored `app/e2e-screenshots`), embedded in the PR body.

How the backend is mocked:
- Server-side Supabase calls (proxy.ts, server components) cannot be intercepted by `page.route`, so `e2e/support/stub-supabase.mjs`
  is a tiny HTTP server for `/auth/v1/user` and `/rest/v1/<table>` serving `e2e/support/fixtures.mjs` (filters are ignored; add
  tables/rows there). The app is started with `NEXT_PUBLIC_SUPABASE_URL` pointing at it.
- Auth: `e2e/support/auth.ts` sets the `sb-sportai-auth` cookie (`base64-` + session JSON); the stub accepts any token.
- Browser-side `/api/*` (chat, routes suggest, Strava) and OSM tiles are mocked per test in `e2e/support/mock-api.ts`.
  ORS/OpenAI/Strava are therefore never called. Add new mocks there when a page starts fetching a new endpoint.
- The app runs with `next dev`: `npm run build` fails offline (next/font/google), while dev falls back to a system font with warnings.
  Screenshot fonts therefore differ from production; do not diff pixels against a real deployment.
