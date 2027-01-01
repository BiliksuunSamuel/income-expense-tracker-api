# 002: Remove the unused Google OAuth setup

Status: Approved

## Why

`src/providers/google.auth.strategy.ts` holds a Google client secret in the source. Nothing uses the strategy: no route has its guard, and its callback route does not exist. The app's Google sign-in goes through `POST /api/authentication/google-auth`, which does not need the secret.

## What to do

- Confirm nothing uses `GoogleAuthStrategy` or `GoogleAuthGuard` beyond their own files and `app.module.ts`. If something does, stop and report.
- Delete both files and remove the strategy from `app.module.ts`.
- Remove `passport-google-oauth20` from `package.json` and the lock file with `npm uninstall`. Change no other dependency version.
- Leave `google-auth`, `GoogleAuthUrl` and everything Firebase as they are.

## Not in this task

Git history. Samuel replaces the secret in Google Cloud, which makes the old one useless. Never print the secret in the report.

## Done when

- `grep -rn "GOCSPX" src test docs` finds only this line.
- All unit tests, the build and the typecheck pass, apart from the two old e2e type errors.

## Completion notes

### What changed

- Nothing used the strategy or guard beyond their own files and `app.module.ts`.
- Deleted `google.auth.strategy.ts` and `google.guard.ts`, and removed the strategy from `app.module.ts`.
- `npm uninstall passport-google-oauth20` (Node 22, npm 10). It also removed its own dependencies: `passport-oauth2`, `oauth`, `base64url`, `uid2`. No other version changed.

### Checks

Node 22: 145 of 145 tests pass, build passes, typecheck shows only the two old e2e errors. The search for the secret's prefix in `src`, `test` and `docs` finds only the line under "Done when". The API was not started.

### Open questions

- The secret is still in Git history until it is replaced in Google Cloud.

## Review (1 Jan 2027)

Approved. Only the unused setup and its own packages went. 145 tests, build typecheck: confirmed.
