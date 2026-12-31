# Athlete Self-Service Account Deletion — Requirements

## Overview

An athlete can delete their own account from Settings. Deletion removes the account and all of the
athlete's data: database rows, uploaded files, the Strava link and the consent records. It is
permanent and immediate. The athlete is offered a data export first.

Related spec: `.kiro/specs/athlete-profile-body-map/` Req 7 (privacy). Per-field and "delete all
health data" deletion already exist (`DELETE /api/privacy/delete`, PR #92). This spec covers the
whole account.

## Legal basis

- GDPR Art. 17 (right to erasure): personal data is erased without undue delay when the person
  asks. Art. 12(3): the request is handled within one month. Deleting immediately meets both.
- GDPR Art. 7(3): withdrawing consent must be as easy as giving it. Consent records
  (`health_consents`) are kept while the account exists as proof that consent was given (Art. 7(1)).
  They are deleted with the account (decision of 31 Dec 2026).
- This summary is not legal advice. A legal review before release is listed under open points.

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
  - Database backups, if any. No backup process is documented in `deploy/`.
  - Data already sent to the athlete's AI provider in past requests.
- Admins can only disable an account (`POST /api/admin/athletes`, AGENTS.md #125). Nothing is deleted.
- Sign-in is Google OAuth only (`app/src/app/login/login-form.tsx`).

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
2.2 It says the deletion is permanent and cannot be undone, and that the athlete can sign up again
    later with a new, empty account.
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
3.6 `allowed_emails` and `feature_access` rows are not changed: they are the admin's access list.
    The admin portal no longer lists the athlete (the auth user is gone). Whether to also remove the
    email from these lists is an open point (Open point 2).

### Req 4 — Logs and audit
4.1 Logs carry the user id, step names, counts and error codes. Never the email, names, file names,
    or any health value (same rule as athlete-profile Req 7.6).
4.2 One log line records that an account was deleted, with the user id and the UTC time, as the
    record that the request was carried out.
4.3 The privacy notice states how long application logs are kept, so the remaining user ids are
    disclosed. The retention period of the Cloud Run log bucket must be checked and written there.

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
- A grace period or "undo". Deletion is immediate (proposed default; see Open point 1).
- Admin-initiated deletion from the portal.
- Deleting data in backups early. Backups follow their own retention (Open point 3).
- Recalling data from AI providers.

## Open points (decide before implementation)
1. Grace period: immediate deletion (proposed) or a 7 to 30 day delay during which the athlete can
   cancel. A delay needs a scheduled job and a "pending deletion" state.
2. Allow-list: keep the email in `allowed_emails` and `feature_access` (proposed, the admin manages
   access), or remove it so the person needs a new invitation.
3. Backups: confirm whether the VM or Supabase stack has database backups, and their retention.
   Without backups, deleted data is gone at once; with them, the privacy notice must state the delay.
4. Legal review of the texts of Req 2 and of the privacy notice.
