# Athlete Self-Service Account Deletion — Requirements

## Overview

An athlete can delete their own account from Settings. Deletion removes the account and all of the
athlete's data: database rows, uploaded files, the Strava link and the consent records. It is
permanent and immediate. The athlete is offered a data export first.

## Decisions (31 Dec 2026)
- Deletion is immediate. No grace period, no undo.
- The athlete's email is removed from `allowed_emails` and `feature_access`. To come back, they need a
  new invitation.
- Consent records are deleted with the account.
- Backups: none known (see "Backups and logs" below for what was checked).
- No legal review while the app is invitation-only. A legal review is required before any public
  release (task 7).

Related spec: `.kiro/specs/athlete-profile-body-map/` Req 7 (privacy). Per-field and "delete all
health data" deletion already exist (`DELETE /api/privacy/delete`, PR #92). This spec covers the
whole account.

## Legal basis

- GDPR Art. 17 (right to erasure): personal data is erased without undue delay when the person
  asks. Art. 12(3): the request is handled within one month. Deleting immediately meets both.
- GDPR Art. 7(3): withdrawing consent must be as easy as giving it. Consent records
  (`health_consents`) are kept while the account exists as proof that consent was given (Art. 7(1)).
  They are deleted with the account (decision of 31 Dec 2026).
- This summary is not legal advice. A legal review is required before any public release.

## What exists today (inventory, checked in the code on 31 Dec 2026)

- Every table that stores an athlete's rows references `auth.users(id) ON DELETE CASCADE`
  (migrations 002 to 035, 26 foreign keys). Deleting the auth user removes them.
- Data NOT removed by the cascade:
  - Storage files. Bucket `activities`: raw FIT/GPX/TCX files under `<user_id>/`. Bucket
    `nutrition`: meal photos under `<user_id>/`. Bucket `audio`: voice recordings (path to check).
    Bucket `recipe-images`: `<recipe_id>.<ext>` for recipes the athlete owns.
  - `strava_webhook_events`: keyed by the Strava athlete id (`owner_id`), no foreign key.
  - `allowed_emails` and `feature_access`: keyed by email, managed by the admin.
  - The Strava authorisation on Strava's side. `POST /api/integrations/strava/disconnect` only
    deletes the stored tokens (`deleteConnection` in `lib/integrations/strava/tokens.ts`); it does
    not revoke access at Strava.
  - Application logs (Cloud Run) that contain the user id.
  - Database backups, if any (see "Backups and logs").
  - Data already sent to the athlete's AI provider in past requests.
- Admins can only disable an account (`POST /api/admin/athletes`, AGENTS.md #125). Nothing is deleted.
- Sign-in is Google OAuth only (`app/src/app/login/login-form.tsx`).

## Backups and logs (checked 31 Dec 2026)

- The VM `sportai-supabase` is created by `deploy/gcp/01_provision_vm.sh` with
  `gcloud compute instances create` and no `--resource-policies`, so no snapshot schedule is attached
  by the script. Google's documentation describes snapshot schedules as something you create and
  attach to a disk; it does not describe one being added by default.
- Not checked: whether a schedule or a manual snapshot was added later in the console. The owner can
  check with:
  `gcloud compute disks describe sportai-supabase --zone europe-west1-b --format="value(resourcePolicies)"`
  (empty means no schedule) and `gcloud compute snapshots list` (lists any snapshot of the project).
- `deploy/gcp/05*_migrate_*.sh` run `pg_dump` and tar the storage volume into a temporary work
  directory during a one-off data migration. They are not a backup process.
- Self-hosted Supabase (Docker Compose) has no automatic database backup.
- Cloud Run logs go to the Cloud Logging `_Default` bucket, kept 30 days by default (Google Cloud
  documentation). Audit logs in `_Required` are kept 400 days; the app does not write there.
  To check the project's setting: `gcloud logging buckets describe _Default --location=global`.
- If a backup process is added later, the privacy notice must state how long a deleted account
  stays in backups.

## Requirements

### Req 1 — Where and who
1.1 Settings has a "Delete account" section, at the bottom, visually separate from other settings.
1.2 Only the signed-in athlete can delete their own account. The user id always comes from the
    session (`supabase.auth.getUser()`), never from the request.
1.3 An account whose email is in `ADMIN_EMAILS` cannot be deleted this way: the endpoint answers
    409 and the section explains why. This stops the last admin from locking the portal. An admin
    removes their email from `ADMIN_EMAILS` first.

### Req 2 — Before deleting
2.1 The section lists, in plain words, what will be deleted: profile, activities and their files,
    training plans, coach conversations, nutrition logs and photos, recipes they created (including
    shared ones), health values and consents, settings including their AI key, the Strava link.
2.2 It says the deletion is permanent and cannot be undone, and that coming back needs a new
    invitation and starts with an empty account.
2.3 It offers "Download my data" first. Phase 1 exports the health data (`GET /api/privacy/export`).
    A full account export is Req 6.
2.4 It says that requests already sent to their AI provider cannot be recalled by the app, and that
    the provider's own retention applies.
2.5 Confirmation needs two steps: the athlete types a confirmation word (`DELETE` in English,
    `SUPPRIMER` in French, case-insensitive), then presses the delete button.
2.6 Recent sign-in: the server accepts the request only if the session's last sign-in is less than
    10 minutes old. Otherwise it answers 401 with a reason, and the UI asks the athlete to sign in
    with Google again, then returns to the section. This protects against a stolen or unattended
    session.

### Req 3 — Deletion
3.1 One request deletes everything. Order, so a failure leaves a usable account rather than a
    half-deleted one with orphaned files:
    1. Revoke the Strava authorisation at Strava, if connected. A Strava failure (network, expired
       token that cannot be refreshed) does not block the deletion; it is logged by code only.
    2. Delete `strava_webhook_events` rows whose `owner_id` is the athlete's Strava id.
    3. Delete the athlete's storage files in all four buckets (Req 3.2).
       3a. Remove the athlete's email from `allowed_emails` and `feature_access` (Req 3.6).
    4. Delete the auth user with the service role (hard delete). The cascade removes every table row.
    5. Check that no row remains for the user id in the tables of Req 5.1. Log the counts only.
3.2 Files: every object under `<user_id>/` in `activities`, `nutrition` and `audio`, listed with
    pagination, and the `recipe-images` object of each recipe the athlete owns (read from
    `recipes.image_path` before step 4). Global recipes are not touched.
3.3 Recipes the athlete owns are deleted, including `shared` ones that other athletes can see, with
    their likes and translations (cascade). The section says so (Req 2.1).
3.4 The request is idempotent. If it fails after step 3, a retry finishes the job. If the auth user
    is already gone, it answers success.
3.5 After success the session is signed out, cookies are cleared, and the athlete sees a page
    confirming the deletion in their language. No email is sent (the app sends none today).
3.6 The athlete's email (normalised like `lib/admin` does) is removed from `allowed_emails` and
    `feature_access` with the service role, before the auth user is deleted (step 3a of Req 3.1).
    The email is read from the session, never from the request. The admin portal no longer lists the
    athlete. To use the app again, the person needs a new invitation. If the email is in
    `ADMIN_EMAILS` the request was already refused (Req 1.3).

### Req 4 — Logs and audit
4.1 Logs carry the user id, step names, counts and error codes. Never the email, names, file names,
    or any health value (same rule as athlete-profile Req 7.6).
4.2 One log line records that an account was deleted, with the user id and the UTC time, as the
    record that the request was carried out.
4.3 The privacy notice states that application logs, which keep the user id, are deleted after
    30 days (Cloud Logging `_Default` default; to confirm with the command in "Backups and logs").

### Req 5 — Safety net for future tables
5.1 A unit test scans `supabase/migrations/` and fails when a table has a `user_id` or `owner_id`
    column without `REFERENCES auth.users(id) ON DELETE CASCADE`, unless the table is in an explicit
    exception list with a reason (`strava_webhook_events`, `allowed_emails`, `feature_access`).
5.2 A unit test fails when a storage bucket is created in a migration and is not handled by the
    file deletion of Req 3.2.

### Req 6 — Full account export (before release of this feature)
6.1 "Download my data" exports all of the athlete's data as JSON: every table of Req 5.1 for their
    user id, plus a list of their stored files with download links valid for a short time.
6.2 Same rules as the health export: signed-in user only, `Cache-Control: no-store`, no other
    athlete's data, logs without content.

### Req 7 — Language and accessibility
7.1 All texts in English and French.
7.2 The section and the confirmation work with the keyboard and a screen reader. The delete button
    stays disabled until the confirmation word matches, and says why.

## Out of scope
- A grace period or "undo" (decided: immediate deletion).
- Admin-initiated deletion from the portal.
- Deleting data in backups early. Backups follow their own retention (Open point 3).
- Recalling data from AI providers.

## Open points
1. The owner runs the two `gcloud` commands of "Backups and logs" to confirm there is no snapshot and
   the log retention.
