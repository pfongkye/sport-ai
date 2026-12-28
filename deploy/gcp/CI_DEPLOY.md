# SportAI — Automated CI/CD deploy to Cloud Run (GitHub Actions)

This replaces the manual `./deploy/gcp/04_deploy_app_cloudrun.sh` run (step 7 of
`MANUAL_DEPLOY.md`). Once configured, every push to `main` that touches app code
builds the image on Cloud Build and deploys it to Cloud Run automatically. You can
also trigger a deploy by hand from the **Actions** tab.

Workflow file: [`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml).

---

## What CI does (and does NOT do)

CI replicates **only the app deploy** — the same thing script 04 does:

1. Ensures the Artifact Registry docker repo `sportai` exists in `europe-west1`.
2. Builds the image on **Cloud Build** from `deploy/gcp/cloudbuild.yaml`
   (`-f docker/Dockerfile --target runner`, build context `app/`), passing the
   `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` **build args**.
   Those are baked into the browser bundle at build time (AGENTS.md #2), so they
   MUST be build args, not just runtime env. Building on Cloud Build also makes the
   image `amd64/linux` regardless of your laptop's architecture (AGENTS.md #27).
3. Deploys to the Cloud Run service `sportai-app` with the exact same flags as the
   script (`--allow-unauthenticated --port 3000 --cpu 1 --memory 512Mi
   --min-instances 0 --max-instances 4`), the runtime env vars, and the Secret
   Manager mounts (`--set-secrets`). `SUPABASE_INTERNAL_URL` is intentionally unset.

**CI never touches** the Compute Engine VM, the Supabase stack, migrations, data, or
Secret Manager values. All of that is a one-time manual setup.

### Assumption: the first manual deploy already happened

CI **assumes** the following already exist from your first-time manual deploy
(`MANUAL_DEPLOY.md` steps 1–6):

- The VM + Supabase stack is up (Caddy TLS on your `nip.io` host).
- The GCP Secret Manager secrets `OPENAI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY`
  and `ORS_API_KEY` (and optionally `STRAVA_CLIENT_SECRET`) exist **and have values**,
  and the Cloud Run runtime service account can read them.

CI only **references** those secrets with `--set-secrets` — it does not create or
populate them. If they are missing, the Cloud Run revision will fail to start. To
(re)create a secret value, use the manual command from `MANUAL_DEPLOY.md` step 6:

```bash
printf '%s' 'sk-...' | gcloud secrets create OPENAI_API_KEY --data-file=- --replication-policy=automatic
# or add a new version to an existing secret:
printf '%s' 'sk-...' | gcloud secrets versions add OPENAI_API_KEY --data-file=-
```

`ORS_API_KEY` (OpenRouteService, read server-side at runtime) is a Secret Manager
runtime secret, **not** a GitHub secret. Create it and grant the runtime SA read
access **before merging** (otherwise the new revision fails to start):

```bash
printf '%s' "$ORS_KEY" | gcloud secrets create ORS_API_KEY --data-file=- --replication-policy=automatic
gcloud secrets add-iam-policy-binding ORS_API_KEY \
  --member=serviceAccount:<PROJECT_NUMBER>-compute@developer.gserviceaccount.com \
  --role=roles/secretmanager.secretAccessor
```

`--set-secrets` replaces the full set on each deploy, so any new runtime secret must
be added to `RUN_SECRETS` in both `deploy.yml` and script 04 (AGENTS.md #38).

---

## Checks before deploy (CI) and branch protection

[`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) runs one job, `app-checks`, in `app/`: `npm ci`,
`npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run build` (with dummy `NEXT_PUBLIC_*` values). It runs on every
pull request, on pushes to `main`, and is called by `deploy.yml` as the `checks` job. The `deploy` job has
`needs: checks`, so a failure stops the deploy before Cloud Build starts (this also applies to manual runs).

It has no `paths:` filter so the check always reports, which a required check needs.

### Which check name to require

- On pull requests, the check appears as **`app-checks`** (workflow `CI`). Require this one.
- In the deploy workflow's own runs it appears as `checks / app-checks`. That only matters for the deploy run
  itself and is not what branch protection should require.

### Recommended `main` protection (set manually, not done by code)

GitHub Settings -> Branches -> Add rule for `main` (or a ruleset):

- Require a pull request before merging (optionally 1 approval).
- Require status checks to pass: add `app-checks`, and enable "Require branches to be up to date".
- Block force pushes and deletions.
- Optional: apply to administrators too.

The same via CLI (replace `<owner>/<repo>`; run it yourself, this repo's workflows never do):

```bash
gh api -X PUT repos/<owner>/<repo>/branches/main/protection --input - <<'JSON'
{
  "required_status_checks": { "strict": true, "contexts": ["app-checks"] },
  "enforce_admins": false,
  "required_pull_request_reviews": { "required_approving_review_count": 0 },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
```

Branch protection on private repos needs a paid GitHub plan. Without it, CI still runs on PRs and gates the deploy,
but merging is not blocked.

---

## ORS quota alert

The app logs one line per ORS response when quota is low, and an error on a 429:

- `[ors-quota] low endpoint=directions remaining=... limit=... pct=...` (severity WARNING)
- `[ors-quota] exhausted endpoint=...` (severity ERROR)

The threshold is `ORS_QUOTA_WARN_PCT` (default 10). Lines contain no coordinates or API key. To be notified,
create a log-based alert in Cloud Logging (Logging -> Log-based alerts -> Create alert) with this query:

```
resource.type="cloud_run_revision"
resource.labels.service_name="sportai-app"
textPayload:"[ors-quota]"
```

Attach a notification channel (email) and set a notification rate limit (for example 1 per day). Self-hosted ORS
only needs `ORS_BASE_URL`; it sends no `X-RateLimit-*` headers, so no `[ors-quota]` lines appear.

---

## Image tagging & rollback

Each CI build tags the image with its commit SHA:

- `…/sportai/sportai-app:<commit-sha>` — the exact build for that commit.

The deploy always points Cloud Run at the **`:<commit-sha>`** tag, so every revision
is traceable to a commit. To **roll back**, redeploy a previous SHA's image:

```bash
gcloud run deploy sportai-app \
  --project <GCP_PROJECT> --region europe-west1 \
  --image europe-west1-docker.pkg.dev/<GCP_PROJECT>/sportai/sportai-app:<old-sha>
```

(Or, from the Cloud Console → Cloud Run → `sportai-app` → Revisions → manage traffic,
roll 100% back to a previous healthy revision.)

---

## One-time GCP setup for CI (Workload Identity Federation)

CI authenticates to GCP **keylessly** with Workload Identity Federation (WIF) — no
long-lived JSON service-account key is ever stored in GitHub. GitHub mints a short-
lived OIDC token, GCP trusts it (scoped to this repo only), and hands back temporary
credentials for a dedicated deploy service account.

Run these once, locally, authenticated as a project owner (`gcloud auth login`).

### 0. Variables used below

```bash
export GCP_PROJECT="your-gcp-project-id"          # same project as the manual deploy
export GCP_REGION="europe-west1"
export GITHUB_REPO="pfongkye/sport-ai"            # owner/repo — locks federation to this repo
export POOL_ID="github-actions"
export PROVIDER_ID="github"
export DEPLOY_SA="sportai-deployer"               # service-account short name

PROJECT_NUMBER="$(gcloud projects describe "$GCP_PROJECT" --format='value(projectNumber)')"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"   # Cloud Run runtime SA
```

### 1. Enable the required APIs

```bash
gcloud services enable \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  --project "$GCP_PROJECT"
```

### 2. Create the Workload Identity Pool + provider (locked to your repo)

```bash
# Pool
gcloud iam workload-identity-pools create "$POOL_ID" \
  --project "$GCP_PROJECT" --location="global" \
  --display-name="GitHub Actions"

# OIDC provider for GitHub, with an attribute CONDITION that restricts federation
# to THIS repository only. Without the condition, ANY GitHub repo could impersonate
# the deploy SA — the condition is the security boundary, do not omit it.
gcloud iam workload-identity-pools providers create-oidc "$PROVIDER_ID" \
  --project "$GCP_PROJECT" --location="global" \
  --workload-identity-pool="$POOL_ID" \
  --display-name="GitHub" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_owner=assertion.repository_owner" \
  --attribute-condition="assertion.repository=='${GITHUB_REPO}'"
```

### 3. Create the deploy service account

```bash
gcloud iam service-accounts create "$DEPLOY_SA" \
  --project "$GCP_PROJECT" \
  --display-name="SportAI GitHub Actions deployer"

export DEPLOY_SA_EMAIL="${DEPLOY_SA}@${GCP_PROJECT}.iam.gserviceaccount.com"
```

### 4. Let the GitHub repo impersonate the deploy SA

```bash
POOL_NAME="$(gcloud iam workload-identity-pools describe "$POOL_ID" \
  --project "$GCP_PROJECT" --location=global --format='value(name)')"

# Bind ONLY tokens whose repository attribute equals your repo.
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA_EMAIL" \
  --project "$GCP_PROJECT" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/${POOL_NAME}/attribute.repository/${GITHUB_REPO}"
```

### 5. Grant the deploy SA the roles it needs

These mirror what script 04 does (build via Cloud Build, push to Artifact Registry,
deploy to Cloud Run, act as the runtime SA, manage the mounted secrets' IAM).

```bash
for ROLE in \
  roles/run.admin \
  roles/cloudbuild.builds.editor \
  roles/artifactregistry.writer \
  roles/storage.admin \
  roles/secretmanager.admin \
  roles/serviceusage.serviceUsageConsumer ; do
  gcloud projects add-iam-policy-binding "$GCP_PROJECT" \
    --member="serviceAccount:${DEPLOY_SA_EMAIL}" \
    --role="$ROLE"
done

# Deploy must be able to "act as" the Cloud Run RUNTIME SA to deploy a revision.
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --project "$GCP_PROJECT" \
  --role="roles/iam.serviceAccountUser" \
  --member="serviceAccount:${DEPLOY_SA_EMAIL}"
```

Why each role:

| Role | Why |
|---|---|
| `roles/run.admin` | create/update the `sportai-app` Cloud Run service & revisions |
| `roles/cloudbuild.builds.editor` | submit builds with `gcloud builds submit` |
| `roles/artifactregistry.writer` | create the repo (if missing) + push images / add tags |
| `roles/storage.admin` | Cloud Build stages the source tarball in a GCS bucket (narrow to `roles/storage.objectAdmin` on that bucket if you prefer least-privilege) |
| `roles/secretmanager.admin` | grant the runtime SA `secretAccessor` on mounted secrets (as script 04's `ensure_secret` does). Drop to `roles/secretmanager.viewer` if you grant those bindings by hand and never want CI to manage them |
| `roles/serviceusage.serviceUsageConsumer` | lets the SA call the enabled APIs in the project |
| `roles/iam.serviceAccountUser` (on the runtime SA) | deploy a revision that RUNS as the runtime SA |

> The **Cloud Build service account** (`${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com`)
> runs the docker build and pushes to Artifact Registry. In most projects it already
> has the roles it needs (`roles/cloudbuild.builds.builder`). If a build fails with a
> push/permission error, grant it `roles/artifactregistry.writer`:
> ```bash
> gcloud projects add-iam-policy-binding "$GCP_PROJECT" \
>   --member="serviceAccount:${PROJECT_NUMBER}@cloudbuild.gserviceaccount.com" \
>   --role="roles/artifactregistry.writer"
> ```

### 6. Get the two values that go into GitHub

```bash
# GCP_WIF_PROVIDER — the full provider resource name:
gcloud iam workload-identity-pools providers describe "$PROVIDER_ID" \
  --project "$GCP_PROJECT" --location=global \
  --workload-identity-pool="$POOL_ID" \
  --format='value(name)'
# → projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-actions/providers/github

# GCP_DEPLOY_SA — the deploy service-account email:
echo "$DEPLOY_SA_EMAIL"
# → sportai-deployer@<GCP_PROJECT>.iam.gserviceaccount.com
```

---

## Where to enter the secrets & variables in GitHub

On github.com, open the repo **`pfongkye/sport-ai`** →
**Settings** → **Secrets and variables** → **Actions**. There are two tabs:

- **Secrets** tab → "New repository secret" (values are hidden/encrypted).
- **Variables** tab → "New repository variable" (values are plain, visible).

### Secrets (Secrets tab)

| Secret name | Example / value | Description |
|---|---|---|
| `GCP_WIF_PROVIDER` | `projects/123456789/locations/global/workloadIdentityPools/github-actions/providers/github` | WIF provider resource name from setup step 6. Stored as a secret to keep the project number out of logs. |
| `GCP_DEPLOY_SA` | `sportai-deployer@your-project.iam.gserviceaccount.com` | Deploy service-account email the workflow impersonates. |

| `CRON_SECRET` | optional | `openssl rand -hex 32` | Bearer token the "Weekly habits tick" workflow sends to `/api/cron/weekly-habits`. Same value as the Secret Manager secret `CRON_SECRET` (see "Weekly recommendation tick"). |

> **Do NOT put app runtime secrets in GitHub** (the one exception is `CRON_SECRET`, which the tick workflow must send). `OPENAI_API_KEY`,
> `SUPABASE_SERVICE_ROLE_KEY`, `ORS_API_KEY`, and `STRAVA_CLIENT_SECRET` live **only in GCP Secret
> Manager** and are mounted into Cloud Run at deploy time via `--set-secrets`.
> Duplicating them in GitHub would be redundant and a bigger leak surface.

### Variables (Variables tab)

| Variable name | Required? | Example | Description |
|---|---|---|---|
| `GCP_PROJECT` | **required** | `sportai-prod` | Your GCP project id (same as the manual deploy). |
| `GCP_REGION` | optional | `europe-west1` | Region. Defaults to `europe-west1` if unset. |
| `SUPABASE_DOMAIN` | **required** | `34-120-55-10.nip.io` | VM's nip.io Supabase host (no scheme). Becomes `NEXT_PUBLIC_SUPABASE_URL=https://<domain>` (build arg). |
| `ANON_KEY` | **required** | `eyJhbGciOi...` | Prod Supabase **anon** key. Public by design (baked into the browser bundle); matches the VM `docker/.env`. A variable, not a secret. |
| `NEXT_PUBLIC_APP_URL` | **required** | `https://sportai-app-xxxx.europe-west1.run.app` | The Cloud Run app URL (auth redirects + Strava callback). Get it after the first deploy. |
| `FEATURE_ROUTES_EMAILS`, `FEATURE_NUTRITION_EMAILS` | optional | `you@example.com` | GitHub **variables**. Emails (comma-separated) allowed to use route suggestions / nutrition. **Unset = off for everyone**, so set your own email to keep using them after this deploy. Data stays in the database. |
| `ADMIN_EMAILS` | optional | `you@example.com` | GitHub **variable**. Emails (comma-separated) allowed to open the admin portal (`/admin`). **Unset = nobody can.** |
| `ALLOWED_EMAILS` | optional | `you@example.com,teammate@example.com` | Login allow-list (exact emails, comma-separated). **Leave unset to allow anyone with a Google login. If you set it, include your OWN email or you'll lock yourself out.** |
| `STRAVA_CLIENT_ID` | optional | `123456` | Strava import client id (not sensitive). Only set it if you want Strava enabled — and make sure `STRAVA_CLIENT_SECRET` exists in Secret Manager. |

| `APP_URL` | optional | `https://sportai-app-xxxx.europe-west1.run.app` | Base URL the weekly tick calls. Unset: the tick skips. |
| `CRON_ENABLED` | optional | `true` | Mounts the Secret Manager secret `CRON_SECRET` into Cloud Run on deploy (must exist). Unset: the cron route answers 503. |

> `ANON_KEY` and `GCP_WIF_PROVIDER` classification is deliberate:
> - `ANON_KEY` is a **variable** — the anon key is public by design (it ships in the
>   browser bundle), so there's no value in hiding it, and keeping it a variable makes
>   it easy to see/update.
> - `GCP_WIF_PROVIDER` is a **secret** — not sensitive in the cryptographic sense, but
>   it embeds the project number; keeping it out of logs/config is tidier.

The workflow runs a **preflight step** that fails with a clear error naming any missing
required secret/variable before it calls gcloud.

---

## Triggers & running a deploy

The workflow runs when:

- **Push to `main`** that changes any of: `app/**`, `docker/Dockerfile`,
  `deploy/gcp/cloudbuild.yaml`, or `.github/workflows/deploy.yml`. Pushes that only
  touch unrelated files (docs, the VM scripts, etc.) do **not** trigger a deploy.
- **Manual dispatch** — this ignores the paths filter and always runs.

### Run a manual deploy

1. GitHub → repo → **Actions** tab.
2. Select **"Deploy app to Cloud Run"** in the left sidebar.
3. Click **"Run workflow"**, choose the `main` branch, and confirm.

This is the CI equivalent of running `./deploy/gcp/04_deploy_app_cloudrun.sh` locally.

### Roll back

See [Image tagging & rollback](#image-tagging--rollback) above — redeploy a previous
`:<commit-sha>` image, or shift traffic to a previous revision in the Cloud Console.

---

## Parity with the manual script

Everything the workflow passes to gcloud is kept identical to
`deploy/gcp/04_deploy_app_cloudrun.sh` and `deploy/gcp/cloudbuild.yaml`:

| Item | Value |
|---|---|
| Service | `sportai-app` |
| Region | `europe-west1` (overridable via `GCP_REGION`) |
| Artifact Registry repo | `sportai` |
| Image | `europe-west1-docker.pkg.dev/<project>/sportai/sportai-app` (tag `:<sha>`) |
| Build | Cloud Build, `-f docker/Dockerfile --target runner`, context `app/`, `NEXT_PUBLIC_*` as build args |
| Deploy flags | `--allow-unauthenticated --port 3000 --cpu 1 --memory 512Mi --min-instances 0 --max-instances 4` |
| Runtime env | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_APP_URL`, (+`ALLOWED_EMAILS`, +`STRAVA_CLIENT_ID` when set) via `^|^` delimiter |
| Secrets | `OPENAI_API_KEY:latest`, `SUPABASE_SERVICE_ROLE_KEY:latest`, `ORS_API_KEY:latest` (+`STRAVA_CLIENT_SECRET:latest` when Strava enabled) |
| `SUPABASE_INTERNAL_URL` | intentionally unset |

The one intentional CI improvement: the script uses only `:latest`; CI tags and deploys
`:<commit-sha>`, for traceability and easy rollback.

> CI does not move `:latest`: re-pointing an existing tag needs `artifactregistry.tags.delete`
> (repoAdmin), which the least-privilege `artifactregistry.writer` role lacks. Nothing deploys `:latest` from CI.

---

## Weekly recommendation tick

The habits agent prepares a replan PREVIEW for each athlete every week (Monday 05:00 in the athlete's
time zone). It never applies anything: the athlete sees "Your weekly recommendation is ready" on the
Plan page and reviews it. Migration `029_weekly_agent_runs.sql` must be applied first (manual, see below).

Why a GitHub Actions tick: Cloud Run may be scaled to zero or down for hours, so an in-app timer does not
survive. The run state is in the database (`weekly_agent_runs`), and `.github/workflows/weekly-habits.yml`
calls `POST /api/cron/weekly-habits` every hour from 10:00 to 22:00 Paris time (`7 8-21 * * *` UTC plus a Paris-hour guard). That tick is the catch-up (a run missed
because the app was down is done by the next tick, planning only the days left) and the retry clock
(4 attempts in total: retries after 15 min, 1 h and 4 h, rounded up to the next hourly tick; after the 4th
failure the rule-based fallback preview is stored).

One-time setup:

```bash
openssl rand -hex 32                      # the secret value
printf '%s' "<value>" | gcloud secrets create CRON_SECRET --data-file=- --replication-policy=automatic
# existing secret: printf '%s' "<value>" | gcloud secrets versions add CRON_SECRET --data-file=-
```

1. Variable `CRON_ENABLED=true` (mounts the secret on the next CI deploy). The manual script
   `04_deploy_app_cloudrun.sh` does the same when `CRON_SECRET` is exported.
2. GitHub **secret** `CRON_SECRET` (same value) and **variable** `APP_URL` (the Cloud Run URL).
3. Redeploy, then run the "Weekly habits tick" workflow once with *Run workflow*. The response is
   `{processed, succeeded, failed, gaveUp, skipped}`. Missing token: 401. `CRON_SECRET` not mounted: 503.

Alternative: Cloud Scheduler with an HTTP target `POST <APP_URL>/api/cron/weekly-habits`, header
`Authorization: Bearer <value>`, schedule `7 * * * *`, attempt deadline 330 s. Use one trigger, not both
(a second one is harmless because runs are claimed atomically, but pointless).

If the tick stops running:

- Symptom: no runs in the Actions tab, no "Your weekly recommendation is ready" banners.
- Cause: GitHub auto-disables scheduled workflows after 60 days without repo activity on public repos, and may delay or drop scheduled runs under load.
- Fix: Actions, "Weekly habits tick", *Enable workflow* (or push any commit), or switch to the Cloud Scheduler alternative above.
- If `APP_URL` or `CRON_SECRET` is missing, the run stays green but shows a "Weekly habits tick not configured" warning annotation and a note in the run summary.

---

## Database migrations (manual workflow)

`.github/workflows/migrate.yml` applies the files in `supabase/migrations/` to the
Supabase Postgres on the VM. It is **manual only** (`workflow_dispatch`), never runs on
push, and its job uses the GitHub Environment `production-db` (required reviewer), so
every run, including a dry run, waits for approval.

How it works: it authenticates with the same Workload Identity Federation setup as the
deploy workflow (`GCP_WIF_PROVIDER`, `GCP_DEPLOY_SA`, `GCP_PROJECT`), then
`deploy/gcp/migrate.sh` streams each pending file over
`gcloud compute ssh --tunnel-through-iap` into
`sudo docker exec -i sportai-db psql -U postgres -d postgres -v ON_ERROR_STOP=1`.
VM `sportai-supabase`, zone `europe-west1-b` (override with `VM_NAME` / `GCP_ZONE`).

- Applied files are recorded in `public.schema_migrations`
  (`filename`, `checksum`, `applied_at`, `applied_by`). Only files not recorded run.
- Each file runs in its own transaction together with its bookkeeping row. A file with its
  own `BEGIN`/`COMMIT`, `CREATE INDEX CONCURRENTLY` or `ALTER TYPE ... ADD VALUE` runs
  without the wrapper (so keep those files idempotent).
- File names must match `^[0-9]{3}_[a-z0-9_]+\.sql$`; anything else aborts the run.
- `dry_run` (default **true**) lists `BASELINE` / `PENDING` files and changes nothing.
  It prints file names only, never table data.
- `baseline_through` (e.g. `021`) records files up to that number as already applied
  **without running them**. It is required while `schema_migrations` is missing or empty,
  and does nothing once those files are recorded. Use it for the first run only.
- If you applied a new file by hand first (for example 022), use `baseline_through=022`
  on the first run. Otherwise use `021` and 022 is listed as pending.
- **Baselined by mistake?** `baseline_through` records files without running them. If it was
  set higher than what was really applied (for example `025` when 024 and 025 were never run),
  those files stay marked applied and never run. Fix it in three runs of the same workflow:
  1. `check_baselined=true`: read-only. For 024 and 025 it prints `objects OK` or `objects MISSING`
     (probes in `deploy/gcp/lib/check_baselined.sql`). It prints names and status only.
  2. `unbaseline=024,025` with `dry_run=true`, then `dry_run=false`. This deletes only rows whose
     `applied_by` starts with `baseline:`. Really applied rows are never removed (shown as `SKIP`).
     Do not un-baseline 001 to 022 that were applied by hand.
  3. A normal run (`dry_run=true`, then `false`): the files are now `PENDING` and run.
  Re-running is safe for 024 and 025: both are idempotent, and each file runs in one transaction
  with its bookkeeping row, so a failed run leaves nothing half applied.
- Selection logic is unit tested: `bash deploy/gcp/test_migrate.sh`.

Run by hand from Cloud Shell (same behaviour):

```bash
export GCP_PROJECT="your-gcp-project-id"
deploy/gcp/migrate.sh --dry-run --baseline-through 021   # list only
deploy/gcp/migrate.sh --baseline-through 021             # first real run
deploy/gcp/migrate.sh                                    # later runs
deploy/gcp/migrate.sh --check                            # read-only: do baselined files really exist?
deploy/gcp/migrate.sh --dry-run --unbaseline 024,025     # list what would be un-baselined
deploy/gcp/migrate.sh --unbaseline 024,025               # remove the baseline rows, then run normally
```

### One-time setup

Run as a project owner. Uses `GCP_PROJECT`, `DEPLOY_SA_EMAIL` (`sportai-deployer@<project>.iam.gserviceaccount.com`)
and `RUNTIME_SA` from the section above, plus:

```bash
export ZONE="europe-west1-b"; export VM="sportai-supabase"

# 1. APIs: IAP tunnel, OS Login, Compute
gcloud services enable iap.googleapis.com oslogin.googleapis.com compute.googleapis.com --project "$GCP_PROJECT"

# 2. OS Login on the VM (lets the deploy SA SSH with its own identity, no project-wide keys)
gcloud compute instances add-metadata "$VM" --zone "$ZONE" --project "$GCP_PROJECT" \
  --metadata enable-oslogin=TRUE

# 3. IAM for the deploy SA (narrowest set that works; sudo needs osAdminLogin)
for ROLE in roles/compute.osAdminLogin roles/iap.tunnelResourceAccessor roles/compute.viewer ; do
  gcloud projects add-iam-policy-binding "$GCP_PROJECT" \
    --member="serviceAccount:${DEPLOY_SA_EMAIL}" --role="$ROLE"
done
# act-as the VM's service account (the default compute SA unless you changed it)
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --member="serviceAccount:${DEPLOY_SA_EMAIL}" --role="roles/iam.serviceAccountUser" \
  --project "$GCP_PROJECT"

# 4. Firewall: allow the IAP range to reach SSH on the VM
gcloud compute firewall-rules create sportai-allow-iap-ssh \
  --project "$GCP_PROJECT" --network default --direction INGRESS --action allow \
  --rules tcp:22 --source-ranges 35.235.240.0/20 --target-tags sportai-supabase
```

`roles/compute.instanceAdmin.v1` also works but is broader than needed. Check the
firewall network with `gcloud compute instances describe "$VM" --zone "$ZONE" --format='value(networkInterfaces[0].network)'`
and replace `default` if it differs.

5. GitHub: **Settings -> Environments -> New environment** `production-db` -> enable
   **Required reviewers** and add yourself. Optionally restrict **Deployment branches** to `main`.
   The secrets and variable are the existing repository ones (no new ones).
6. Merge the PR (the workflow can only be dispatched once the file is on the default branch).
7. **Actions -> Apply DB migrations -> Run workflow** with `dry_run` checked and
   `baseline_through` = `021`. Approve the run. Expect `BASELINE 001..021` (and `PENDING 022` once it is on main).
8. Run again with `dry_run` unchecked and the same `baseline_through`. Later runs: leave `baseline_through` empty.

Troubleshooting: `Permission denied (publickey)` or `Required 'compute.instances.get'` means
step 2 or 3 is missing; `failed to connect to backend` means the firewall rule (step 4) or
IAP API (step 1) is missing. `unexpected response while checking schema_migrations` on a fresh
runner was gcloud's first-run ssh-keygen output on stdout; `migrate.sh` now creates the key first
(AGENTS.md #93). `VM sportai-supabase is TERMINATED, not RUNNING`
means the daily schedule stopped the VM (23:00 to 08:00 Paris); run later or start it (AGENTS.md #94).
