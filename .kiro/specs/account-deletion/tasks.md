# Athlete Self-Service Account Deletion — Tasks

> One PR per task, each from its own worktree on a new branch off the latest `origin/main`.
> Before each PR: lint, `npx tsc --noEmit`, vitest in `app/`. UI PRs add Playwright specs and
> committed screenshots in `docs/pr-screenshots/account-deletion/`.
> Decisions of 31 Dec 2026 are in `requirements.md`.

## Checks first
- [ ] Verify on a local Docker stack: `deleteUser` with and without the athlete's storage files
      (design "Risk"), and `last_sign_in_at` after a Google re-sign-in. Record results in AGENTS.md.
- [x] Backups and log retention checked in the repo and in Google's documentation ("Backups and
      logs" in requirements.md). Owner to confirm with the two `gcloud` commands listed there.

## Implementation
- [x] 1. Safety-net tests: migration scan (Req 5.1) and bucket list (Req 5.2). No behaviour change. (done in #96)
- [x] 2. `lib/integrations/strava/deauthorize.ts`, used by the existing disconnect route. (done in #97)
- [x] 3. `lib/account/storage-cleanup.ts` and `lib/account/delete-account.ts` with unit tests. (done in #101)
- [x] 4. `DELETE /api/account` with route tests, and the `/account-deleted` page. (done in #101)
- [x] 5. Full account export, `GET /api/account/export` (Req 6). (done in #98)
- [x] 6. Settings section (Req 2, 7) with e2e specs and screenshots (en, fr, desktop, mobile). (done in #104)
      The auth callback `next` open redirect was fixed in #104 (`lib/auth/safe-next.ts`).
- [ ] 7. Privacy notice update (Req 2.4, 4.3). Legal review before any public release (not needed
      while the app is invitation-only).
