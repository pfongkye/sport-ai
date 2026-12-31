# Athlete Self-Service Account Deletion — Design

## Endpoint

`DELETE /api/account` with body `{ confirm: string }`.

| Status | When |
|---|---|
| 401 `Unauthorized` | No session |
| 401 `api.accountReauthRequired` | Last sign-in older than 10 minutes (Req 2.6) |
| 400 `api.accountConfirmMismatch` | `confirm` is not `DELETE` / `SUPPRIMER` (case-insensitive) |
| 409 `api.accountAdminCannotDelete` | Email in `ADMIN_EMAILS` (Req 1.3) |
| 500 `api.accountDeleteFailed` | A step failed; the response names the step, never data |
| 200 `{ deleted: true, steps }` | Done, or the auth user was already gone (Req 3.4) |

The handler signs the session out and clears cookies on 200. The client then goes to
`/account-deleted` (public page, both languages).

Recent sign-in: read `user.last_sign_in_at` from `supabase.auth.getUser()`. The value is set by
GoTrue on each sign-in. To check on the self-hosted GoTrue version: that `last_sign_in_at` is
updated on a Google re-sign-in and is returned by `GET /auth/v1/user` (AGENTS.md #125 notes a
similar unverified point for `banned_until`).

## Code layout

- `lib/account/delete-account.ts`: `deleteAccount(deps, userId)` runs the steps of Req 3.1 in
  order. `deps` holds the service-role client, the Strava revoke function and a clock, so every step
  is unit tested with fakes. Returns `{ ok, steps: [{ name, status, count? }] }`.
- `lib/account/storage-cleanup.ts`: lists and removes `<user_id>/` objects per bucket with
  pagination (Supabase Storage `list` returns at most 100 objects per call by default), and the
  owned recipe images. The bucket list is a constant `USER_BUCKETS` read by the Req 5.2 test.
- `lib/integrations/strava/deauthorize.ts`: `POST https://www.strava.com/oauth/deauthorize` with
  the athlete's access token, refreshed first if expired. Reused by
  `/api/integrations/strava/disconnect`, which today only deletes the stored tokens (to fix in the
  same PR; Strava then stops sending events for the athlete).
- `app/api/account/route.ts`: auth, recent sign-in, confirmation word, admin check, then
  `deleteAccount`.
- `app/account-deleted/page.tsx`: static confirmation page.
- `components/settings/delete-account-section.tsx`: Req 2 texts, export button, confirmation input,
  delete button, re-sign-in flow.
- `lib/account/full-export.ts` and `GET /api/account/export` for Req 6.

## Deletion steps in detail

1. **Strava.** Read `strava_connections` for the user (service role). If present: decrypt the
   access token, refresh if `expires_at` has passed, call deauthorize. Record `revoked`,
   `not_connected` or `failed:<code>`. Keep `athlete_id` for step 2.
2. **Webhook events.** `DELETE FROM strava_webhook_events WHERE owner_id = <athlete_id>`.
3. **Files.** For `activities`, `nutrition`, `audio`: list `<user_id>/` recursively, remove in
   batches. For `recipe-images`: `SELECT image_path FROM recipes WHERE owner_id = <user_id> AND
   image_path IS NOT NULL`, remove those paths. Record counts.
3a. **Access lists.** With the service role: `DELETE FROM allowed_emails WHERE email = <email>` and
   `DELETE FROM feature_access WHERE email = <email>`, the email from the session, normalised with the
   same helper as `lib/admin`. Record counts.
4. **Auth user.** `auth.admin.deleteUser(userId)` (hard delete). A "user not found" answer counts as
   success (idempotent).
5. **Check.** For each table of the Req 5.1 scan, count rows for the user id with the service role.
   Any non-zero count is logged as an error by table name and count; the response is still 200
   because the account is gone, and the log line is the alert.

### Risk: deleteUser blocked by storage ownership

Some Supabase Storage versions keep `storage.objects.owner` as a foreign key to `auth.users`, and
`deleteUser` then fails with "Database error deleting user" while the athlete still owns files.
Step 3 runs before step 4 for this reason. To verify on the self-hosted stack: delete a test user
that owns a file, with and without step 3.

## Data model

No new table. No migration, unless the check of the risk above shows a foreign key that needs a
change.

## Testing

- Unit (vitest): each step with fakes, order of calls, a failure at each step (state left, retry
  finishes), idempotency, logs contain no email, file name or value (canary).
- Static: Req 5.1 migration scan, Req 5.2 bucket list.
- Route tests: every status of the table above.
- e2e (Playwright, `app/e2e`): the stub gains `DELETE /auth/v1/admin/users/:id` and storage list
  and remove. States: default section, confirmation word wrong and right, re-sign-in needed, admin
  blocked, success page. English and French, desktop and mobile 360x800. Screenshots committed
  under `docs/pr-screenshots/account-deletion/`.
- Manual, on a staging or local stack with Docker: delete a test athlete with activities, a file, a
  Strava link and a shared recipe; check every table count is zero and the files are gone.
