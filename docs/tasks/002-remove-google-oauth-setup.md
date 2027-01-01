# 002: Remove the unused Google OAuth setup

Status: Ready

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
