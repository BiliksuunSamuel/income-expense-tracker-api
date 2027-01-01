# 004: Accept only known callers

Status: Approved

## Why

Callers should be the admin console (`https://iet-console.plinthconsult.com`), the website (`https://iet.plinthconsult.com`), the mobile app, and Paystack. Today any website can call the API from a browser (`origin: '*'`), the full API docs are public at `/`, and the host's own address can be called directly, which skips Cloudflare.

Samuel sets the Cloudflare rules. This task is the API's side. None of it replaces sign-in: a caller's name can be faked, so every route keeps its guards.

## What to build

Move the HTTP set-up in `src/main.ts` into a function that tests can call. Keep the order and the raw body that Paystack's signature needs.

### 1. CORS

- `WebOrigins`: a comma-separated list, trimmed, compared exactly. Unset means the two addresses above.
- Outside production, also allow `http://localhost` and `http://127.0.0.1` on any port.
- A request with no `Origin` (mobile app, Paystack, server-side calls) goes through as now.
- An unknown origin gets no CORS headers. It must not cause a 500.

### 2. API docs

- Swagger only outside production.
- In production `GET /` answers 200 with `{ "status": "ok" }` and nothing else, without a token. The host's health check may use it.

### 3. Calls that skip Cloudflare

- `EdgeKey`: optional. When set, every request except `GET /` must carry the same value in `X-Edge-Key`, which Cloudflare adds. Otherwise answer 403 `{ "message": "Forbidden" }`, before the body is read. Compare in constant time.
- When unset, nothing is checked. In production, log one warning at start.
- It covers Paystack's two routes as well, since they also come through Cloudflare.
- Never log the value. `HttpExceptionFilter` logs request headers: leave this one out.

## Not in this task

- Rate limits and the Cloudflare rules.
- The mobile app.
- Reading or editing `.env`.

## Tests

- each allowed origin gets its own CORS header, including on a preflight with `Authorization`
- refused: another origin, `http://` in place of `https://`, `https://iet.plinthconsult.com.evil.com`, and localhost in production
- no `Origin` works
- in production, no docs at `/`, `/-json` or `/-yaml`
- with `EdgeKey` set: missing and wrong are 403, right passes, `GET /` passes; unset passes
- a Paystack webhook with a good signature still passes after the move
- no log holds the edge key

## Done when

- All unit tests, the build and the typecheck pass, apart from the two old e2e type errors.
- The report says whether anything uses the Socket.IO gateway. It takes connections without sign-in and repeats any `signIn` message to everyone connected. Report only; change nothing there.

## Completion notes

### What changed

- The HTTP set-up is `configureApp` in `src/app.setup.ts`. The edge key check comes first, then CORS, the body parsers, the filter, and Swagger or `GET /`.
- New settings `WebOrigins` and `EdgeKey`. Production means `NODE_ENV=production`.
- `HttpExceptionFilter` leaves out `x-edge-key`.
- Socket.IO answers outside Express, so a middleware never sees it. With `EdgeKey` set, its handshake asks for the key too (403, with Socket.IO's own body), and its client script is no longer served. The gateway itself is unchanged.
- Tests in `test/known-callers.spec.ts`.

### Checks

Node 22: 176 of 176 tests pass, build passes, typecheck shows only the two old e2e errors. The API was not started.

### Socket.IO gateway

It is live and the mobile app uses it: it connects at start, sends `signIn` with `userId` and `tokenId` after sign-in, and signs itself out on a `signIn` for its user with another `tokenId`. Because the gateway asks for no sign-in and repeats to everyone, anyone who connects sees those ids, and anyone who knows a `userId` can sign that user out. A `tokenId` alone does not sign anyone in. The app's other events have no handler. No socket use was found in the console or website.

### Open questions

- The website's code calls itself `ie-tracker.plinthconsult.com`; this task says `iet.plinthconsult.com`. The default follows the task.

## Review (1 Jan 2027)

Approved. CORS, the hidden docs and the edge key match the spec, and covering Socket.IO with the edge key was needed. 176 tests, build typecheck: confirmed. The Socket.IO finding is task 005.
