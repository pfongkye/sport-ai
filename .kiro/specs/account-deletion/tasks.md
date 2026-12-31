# Athlete Self-Service Account Deletion — Tasks

> One PR per task, each from its own worktree on a new branch off the latest `origin/main`.
> Before each PR: lint, `npx tsc --noEmit`, vitest in `app/`. UI PRs add Playwright specs and
> committed screenshots in `docs/pr-screenshots/account-deletion/`.
> Decide the open points in `requirements.md` before task 3.

## Checks first
- [ ] Verify on a local Docker stack: `deleteUser` with and without the athlete's storage files
      (design "Risk"), and `last_sign_in_at` after a Google re-sign-in. Record results in AGENTS.md.
- [ ] Find out whether database backups exist on the VM and their retention (Open point 3), and the
      Cloud Run log retention (Req 4.3).

## Implementation
- [ ] 1. Safety-net tests: migration scan (Req 5.1) and bucket list (Req 5.2). No behaviour change.
- [ ] 2. `lib/integrations/strava/deauthorize.ts`, used by the existing disconnect route.
- [ ] 3. `lib/account/storage-cleanup.ts` and `lib/account/delete-account.ts` with unit tests.
- [ ] 4. `DELETE /api/account` with route tests, and the `/account-deleted` page.
- [ ] 5. Full account export, `GET /api/account/export` (Req 6).
- [ ] 6. Settings section (Req 2, 7) with e2e specs and screenshots (en, fr, desktop, mobile).
- [ ] 7. Privacy notice update (Req 2.4, 4.3) and legal review (Open point 4). Release after this.
