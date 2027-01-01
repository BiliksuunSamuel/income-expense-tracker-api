# 001: Enforce sign-in codes for app users

Status: Approved

## Why

App users' codes are sent but nothing depends on them:

- `PATCH /api/authentication/forgot-password` needs only an email and returns a token that works everywhere. It can read that user's data, and `reset-password` accepts it with no code entered.
- `login`, `register` and `otp-resend` also return a fully working token before the code is entered.
- `otp-verify` allows unlimited guesses. Codes are stored in plain text.
- `forgotPassword` never sets `otpExpiryTime`, so its code can already be expired.
- `AuthMiddleware` lets the request continue when its own check throws, for example on a database error.
- `smsNotificationActor` and `AuthMiddleware` log codes and decoded tokens.

The console already does this properly. Follow `src/services/admin-auth.service.ts`, `src/utils/otp.ts` and `src/constants/otp.policy.ts`.

## What to build

### 1. Pending tokens

- `login`, `register`, `forgot-password` and `otp-resend` return a **pending** token: a JWT with a `pending` claim of `login`, `signup` or `reset`, expiring after 30 minutes. `otp-resend` keeps the purpose of the token it was called with.
- A pending token works only on `otp-verify` and `otp-resend`. Those two routes accept only pending tokens. Every other guarded route answers 401 to one.
- Enforce this in the guard or strategy, not only in middleware, so a route excluded from `AuthMiddleware` is still covered.
- Asking for a code must not sign the user out elsewhere: leave `tokenId` and `authenticated` alone until the code is verified. Otherwise anyone who knows an email can end that user's session.
- The app review account (`systemEmail` in `login`) still skips the code after a correct password, so it gets a session token.

### 2. Codes

- Store only `hashOtp(code)`, in a new field. Stop writing `verificationCode` and unset it when a user's next code is sent or verified.
- Codes last 10 minutes for app users, on every path including forgot password.
- Use the limits in `OtpPolicy`: 5 wrong guesses throws the code away, 60 seconds between codes, 5 codes an hour. Answer 429 with the same wording as the console.
- Count guesses with an atomic update, so parallel requests can't get extra guesses.
- A code works once, and only for the purpose it was sent for. A `reset` code can't complete a `login`.

### 3. Verify and reset

- `otp-verify` with a right code rotates `tokenId`, sets `authenticated: true` and returns a session token in the response shape used today.
- For `reset`, it also opens a 10 minute window in which `reset-password` is allowed. `reset-password` outside that window answers 403. A successful reset closes the window and rotates `tokenId`.

### 4. Tokens already issued

- `AuthMiddleware` also answers 401 when the stored user has `authenticated === false`. Tokens handed out before this change, where no code was entered, then stop working. Treat a missing value as allowed, for older users.
- When its check throws because the token is invalid, answer 401. When the database fails, answer 503. Never continue.

### 5. Keep secrets out

- Remove codes, message text, tokens and decoded tokens from the logs on these paths, including `login` and `googleAuth` error logs, which log the whole request.
- Keep every new field out of `toUserReponse` and add it to the list in `src/utils/privacy.ts`.

## Keep the app working

Paths, request bodies and response shapes stay the same. The Flutter app should need no change if it goes: request code, `otp-verify`, then use the token that returns. Codes still go by email in this task.

## Not in this task

- SMS codes for app users (task 002).
- Hiding whether an email has an account.
- Google sign-in, other than its logging.

## Tests

New `test/user-auth.spec.ts`, with stand-ins as in `test/admin-auth.spec.ts`:

- a pending token is refused by a normal guarded route and by `reset-password`
- a session token is refused by `otp-verify`
- forgot password, verify, reset works; reset without verify is refused; reset after the window is refused
- a code fails after 5 wrong guesses, after 10 minutes, on second use and for another purpose
- cooldown and hourly limit answer 429
- asking for a code leaves an existing session working
- an old token for a user with `authenticated: false` is refused
- a database error in `AuthMiddleware` does not let the request through
- no response or log contains the code

## Done when

- All unit tests, the build and the typecheck pass. `test/app.e2e-spec.ts` already has two type errors; leave them.
- The report says whether any route depends on a token from before the code is entered.

## Open question for Samuel

Does the app use `reset-password` for a signed-in user changing their password? If so, that screen will get a 403 and needs its own endpoint that asks for the current password.

## Completion notes

### What changed

- `login`, `register`, `forgot-password` and `otp-resend` return a 30 minute pending token. `otp-verify` and `otp-resend` accept only those (`PendingJwtStrategy`). `JwtStrategy`, `AuthMiddleware` and `getAuthDetails` refuse them.
- Codes are hashed, last 10 minutes and follow `OtpPolicy`. Guess counting, code use, sending and the reset window are each one atomic update.
- Asking for a code no longer changes `tokenId`, `authenticated`, `isLoggedIn` or `resetPassword`.
- `AuthMiddleware`: 401 for a bad token or `authenticated: false`, 503 when the database fails.
- Secrets removed from logs, including in `MailService`, the global exception filter, the invoice actor and the Google repository method.

### Checks

Node 22 (as in the Dockerfile): 139 of 139 tests pass (22 new), build passes, typecheck shows only the two old e2e errors. On Node 26 five suites already failed before this change (an old JWT dependency).

Not run against a real database or mail server, nor with the Flutter app.

### Does any route depend on a token from before the code?

Only `otp-verify` and `otp-resend`. The app calls `reset-password` with the token that `otp-verify` returns.

### Beyond the spec

- `forgot-password` and `reset-password` are now excluded from `SubscriptionMiddleware`. It answered 401 to `forgot-password` from a signed-out user, so that flow could not have worked.
- `SubscriptionMiddleware` runs before `AuthMiddleware`, and answered 401 when the database failed, which signs the app out. It now answers 503.
- Pending responses still say `authenticated: false` (the app opens its code screen on that), with `tokenId: null`.
- `fake-model.ts` now supports `$unset`, and `null` matches a missing field.

### Interpretation

Wrong guesses answer 401, as the console does. 429 is for the send limits.

### Behaviour to expect

- Signing in again within 60 seconds answers 429 and gives no token, so the app cannot reopen the code screen until the wait is over.
- A code flow that is under way at deploy time has to be started again.

### Open questions

- Reset password: the app has no signed-in password change. Its reset screen is only reached from forgot password.
- `forgot-password` still returns the user's profile (name, phone, picture) to anyone who knows the email. Trimming it keeps the shape but was not in scope.
- Anyone who knows an email can use up its 5 codes an hour, blocking that user's sign-in by code.
- `src/providers/google.auth.strategy.ts` has a Google client secret in the source. Consider rotating it.

## Review (1 Jan 2027)

Checked against the spec: pending tokens, hashed codes, atomic guess counting, the reset window, 401 and 503 handling and the log clean-up are all right. 139 tests, build typecheck: confirmed.

Leaving `forgot-password` out of `SubscriptionMiddleware` is right, and it makes the route public for the first time. Three changes follow from that.

### 1. `forgot-password` must ignore any token it is sent

It is still covered by `AuthMiddleware`, which answers 401 to a pending, expired or replaced token. Someone who starts signing in, goes back and taps Forgot password is refused if the app attaches the token it holds. Exclude `PATCH api/authentication/forgot-password` from `AuthMiddleware`. Leave `reset-password` covered.

Test: `forgot-password` answers 200 with a pending token, an old session token, `Bearer null` and no token.

### 2. `forgot-password` must not return the profile

Anyone signed out can now read a user's name, phone and picture from an email. For the `reset` purpose, from `forgot-password` and `otp-resend`, return only the email the caller already knows and the flags the app needs (`isLoggedIn`, `authenticated`, `resetPassword`, `otpExpiryTime`). Keep the other keys the app's model requires, as null. Do not return the user `id` unless the app needs it; say so in the report if it does.

Test: no name, phone, picture, currency or role in either response.

### 3. Reset codes must not get in the way of signing in

Login, signup and reset share one code, one cooldown and one hourly limit. A signed-out caller can use up all 5 sends, or replace the code a user is about to type. Give `reset` its own code hash, expiry, attempts, last sent time and send window. Login and signup keep sharing the existing ones. Keep the new fields out of responses and the data download. A successful password reset clears both codes.

Someone can still use up a user's reset codes for an hour. That is accepted for now.

Tests: 5 reset sends leave login working; asking for a reset code leaves a login code valid; each purpose keeps its own guess count.

### Not in this round

- "Wait Ns" on signing in again within 60 seconds: accepted.
- The Google client secret: Samuel rotates it, then a separate small task removes it from the source.

Append `## Completion notes, round 2` and set the status back to `Done (pending review)`.

## Completion notes, round 2

### What changed

1. `forgot-password` is excluded from `AuthMiddleware`. `reset-password` is still covered.
2. For `reset`, both `forgot-password` and `otp-resend` return `user` as only `email`, `isLoggedIn`, `authenticated`, `resetPassword` and `otpExpiryTime`.
3. Reset codes have their own `resetCode*` fields (hash, expiry, attempts, last sent, window, sends), also kept out of responses and the data download. Login and signup share the old ones. A successful password reset clears both codes.

### Checks

Node 22: 145 of 145 tests pass (6 new), build passes, typecheck shows only the two old e2e errors. The new any-token test fails without the exclusion. Not run against a real database or mail server, nor with the Flutter app.

### Deviations

- The app needs no `id` and no other keys: every field of its `User` model is nullable or has a default (`user.g.dart`), so none are sent as null.
- A pending token can be read by whoever holds it, and it carried `id` and `phoneNumber`. A `reset` token now holds only `email` and `pending`, and `otp-verify` and `otp-resend` find the account by that email. Login and signup tokens are unchanged.
- The old cooldown test no longer expects `forgot-password` to get 429 straight after a login.

### Open questions

None new.

## Review, round 2 (1 Jan 2027)

Approved. All three changes are right, and both deviations are improvements: the reset token no longer names the user's id or phone number, and the reply leaves out the null keys. 145 tests, build typecheck: confirmed. Still to check by hand after deploy: sign up, sign in and forgot password in the real app.
