# Connectors (Garmin, COROS, Strava)

Connectors import activities from a sports platform into SportAI, so an athlete does not need Strava.
Athletes link them in **Settings > Connectors** (`/settings/connectors`). Strava lives on that page too.

| Connector | How it authenticates | Env vars (server only) | Redirect URI to register |
|---|---|---|---|
| Garmin | OAuth 2.0 with PKCE (Garmin Connect Developer Program) | `GARMIN_CLIENT_ID`, `GARMIN_CLIENT_SECRET` | `<app URL>/api/integrations/garmin/callback` |
| COROS | OAuth 2.0 authorization code (COROS Open API) | `COROS_CLIENT_ID`, `COROS_CLIENT_SECRET` | `<app URL>/api/integrations/coros/callback` |
| Strava | OAuth 2.0 | `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | `<app URL>/api/integrations/strava/callback` (see README "Connecting Strava") |

`<app URL>` is `NEXT_PUBLIC_APP_URL` (for example `https://sportai-app-xxxx.europe-west1.run.app`). It must match
exactly, including `https` and no trailing slash.

A connector whose two env vars are not both set shows "not set up on this server yet" instead of a Connect button.
Nothing breaks for the others.

## Who must do what

Garmin and COROS do not hand out API keys on sign-up. The person who runs the app (the deployer) applies once per
provider. Athletes then connect with their own Garmin or COROS account.

### 1. Get the keys

**Garmin.** Apply to the Garmin Connect Developer Program (<https://developer.garmin.com/gc-developer-program/>).
Approval is for a business or a project with a described use. Ask for the **Activity API**. Garmin then gives you a
consumer key and secret (use them as client id and secret) and a developer portal where you register:
- the OAuth redirect URI from the table above,
- the endpoint configuration for the Activity API (this app only *pulls*: it calls Garmin when the athlete opens
  the import list, so Garmin's push/ping endpoint is not used).

**COROS.** Apply for the COROS Open API (<https://open.coros.com>, "API application"). COROS reviews the
application and then sends a client id and secret. Give them the redirect URI from the table above.

Approval time is set by the provider and can take weeks. Use the same redirect URI for local and production only
if the provider allows several; otherwise register the production one and test on the deployed app.

### 2. Put the keys in the app

Keys are read by the Next.js server. Never expose them with a `NEXT_PUBLIC_` prefix and never commit them.

**Local development** (`app/.env.local`):

```bash
GARMIN_CLIENT_ID=...
GARMIN_CLIENT_SECRET=...
COROS_CLIENT_ID=...
COROS_CLIENT_SECRET=...
```

Restart `npm run dev` (or rebuild the Docker `app` service: `docker compose --env-file .env up -d --build app`).

**Cloud Run from your machine** (`deploy/gcp/.deploy.env`, then `./deploy/gcp/04_deploy_app_cloudrun.sh`): set both
variables of a pair. The script stores the secret in Secret Manager (`GARMIN_CLIENT_SECRET`, `COROS_CLIENT_SECRET`)
and passes the client id as a plain env var. A pair with only one value is skipped with a warning.

**Cloud Run from GitHub Actions** (`deploy.yml`): create the secret in Secret Manager with a value, then set the
repository variable:

```bash
printf '%s' "$GARMIN_CLIENT_SECRET" | gcloud secrets create GARMIN_CLIENT_SECRET --data-file=-
gh variable set GARMIN_CLIENT_ID --body "<client id>"
```

Do the same for `COROS_*`. The deploy mounts the secret only when the variable `<NAME>_CLIENT_ID` is set. If the
variable is set but the secret does not exist, the Cloud Run revision fails to start.

### 3. Apply the database migration

`supabase/migrations/036_connector_connections.sql` creates `connector_connections`. Apply it like every
migration (the "Apply DB migrations" GitHub workflow, or `deploy/gcp/migrate.sh`). The page works without it only
until someone connects: saving the connection fails with an error banner.

Tokens are encrypted with the same `encrypt_api_key` / `decrypt_api_key` functions as the AI keys, so
`SUPABASE_ENCRYPTION_KEY` must be set (README step 4). The athlete's own client can read non-secret columns and
delete the row; token columns are not readable with the anon or authenticated key.

## How an import works

1. **Connect:** `GET /api/integrations/<id>/connect` sets `<id>_oauth_state` (and `<id>_oauth_verifier` for Garmin)
   as httpOnly cookies and redirects to the provider.
2. **Callback:** `GET /api/integrations/<id>/callback` checks the state, exchanges the code, stores encrypted tokens
   and returns to `/settings/connectors?connector=<id>&status=connected|denied|invalid_state|error`.
3. **List:** `GET /api/integrations/<id>/activities` returns recent activities with `alreadyImported`.
   Garmin is read in 24 h windows over the last 14 days; COROS over the last 30 days.
4. **Import:** `POST /api/integrations/<id>/import` with `{ "activityIds": ["..."] }` downloads each FIT file, parses
   it with the existing FIT importer and inserts it through the shared path. `source` is `garmin` / `coros`,
   `external_id` is `garmin_<id>` / `coros_<id>`, so a second import of the same activity is a skipped duplicate.
   The original FIT file is kept in Storage. At most 25 per call.
5. **Disconnect:** `POST /api/integrations/<id>/disconnect` deletes the tokens (and calls Garmin's deregistration).
   Imported activities stay.

Access tokens are refreshed automatically a couple of minutes before they expire. If the provider refuses the
refresh, the athlete sees "Reconnect <name> in Settings".

## Verification status

What was run: unit tests for both providers with mocked HTTP (authorize URL, token exchange and refresh, listing,
file download, error mapping), token refresh logic, and Playwright specs for the Connectors page with the API
mocked.

What was **not** run: any call to a real Garmin or COROS server, because this repository has no partner keys.
The endpoint URLs, field names and response shapes in `app/src/lib/integrations/connectors/garmin.ts` and
`coros.ts` were written from the providers' public documentation and could differ from what the approved API
returns (for example the COROS token response layout, or a Garmin account whose activities are only available by
push). The first real connect is the test. If it fails, the server log line starts with
`[connectors/<id>/callback]` or the response body of the failing call is in the error shown in the import panel.
The provider calls are isolated in those two files.

## Adding another connector

1. Add `app/src/lib/integrations/connectors/<name>.ts` that implements `ConnectorProvider` (`types.ts`).
2. Register it in `registry.ts` and add its id to the `provider` CHECK in a new migration.
3. Add its look (one letter and a color) in `app/(app)/settings/connectors/page.tsx`, the id to `ConnectorCard`,
   and `connectors.<id>.description` to both dictionaries.
4. Add its env vars to `.env.local.example`, `.deploy.env.example`, `04_deploy_app_cloudrun.sh`, `deploy.yml`
   and the table above.
