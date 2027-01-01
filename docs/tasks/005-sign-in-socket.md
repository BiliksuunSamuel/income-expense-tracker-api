# 005: Sign-in on the socket

Status: Approved

## Why

The Socket.IO gateway takes connections from anyone and repeats every `signIn` message to everyone connected. Anyone can watch users' `userId` and `tokenId` as they sign in, and anyone who knows a `userId` can sign that user out. The mobile app uses `signIn` to sign out a user's other devices, so that has to keep working.

## What to build

- A connection must carry a session token in the handshake: `auth: { token }`. Check it by the same rules as `AuthMiddleware`: valid, not pending, same `tokenId` as stored, `authenticated` not false, account not suspended. Share that check with the middleware rather than copying it.
- Refuse the connection otherwise, with the message `Unauthorized`. If the database fails, refuse with `Service unavailable`.
- The token that has just been replaced by a new sign-in must not connect.
- Put each connection in a room for its own user.
- On `signIn`, ignore what the client sent. Send `{ userId, tokenId }`, taken from the connection's checked token, only to that user's room, leaving out the sender. Keep the event name and field names the app reads.
- The API already refuses a replaced token on every request. This event only makes other devices react at once, so a missed event is not a security problem.
- Never log a token, a `tokenId` or the payload.
- Keep the edge key check from task 004 working.

## The app's side

Do not change the app here. In the completion notes, write the exact contract for it: when to connect (after sign-in, not at start), what to send, what it receives, what it gets when refused, and what to do after signing out or getting a new token.

Versions already installed connect without a token and will be refused. They lose only the instant sign-out. Confirm from the app's code that a refused connection does not stop it working or make it retry without pause, and report what you find.

## Tests

With a real Socket.IO client against a test app (add `socket.io-client` as a dev dependency if it isn't there):

- refused: no token, a bad one, a pending one, a replaced one, a suspended user
- two devices of one user: the second signing in reaches the first
- another user's connection receives nothing
- a forged `userId` in the payload is ignored
- a database failure refuses the connection
- no log holds a token or `tokenId`

## Done when

All unit tests, the build and the typecheck pass, apart from the two old e2e type errors.

## Completion notes

### What changed

- `checkSession` in `src/utils/session.ts` is the one check, used by `AuthMiddleware` and the gateway.
- The gateway checks the token in the handshake, puts the connection in `user:<id>`, and sends `signIn` from the checked token to that room only, without the sender. It logs no token, `tokenId` or payload.
- Added to the task: the session is checked again on each `signIn`. Without this, a connection opened before its token was replaced could send its old `tokenId` and sign out the newest device. Such a connection is now disconnected.
- `socket.io-client@4.8.1` as a dev dependency. Tests in `test/sign-in-socket.spec.ts`.

### Contract for the app

- **When:** once there is a session: after sign-in, and on start when a stored session is restored. Never without one.
- **Connect:** the API address the app already uses, `transports: ['websocket']`, `auth: {'token': <session token>}`, and `forceNew: true`. Without `forceNew`, client 3.0.2 hands back the old socket with the old auth.
- **Send:** `signIn`, no payload needed, once after signing in. Anything sent is ignored. The other events the app emits (`transaction`, `budget` and so on) have no handler.
- **Receive:** `signIn` with `{ userId, tokenId }`, only from the same user's other connections. Keep the current comparison.
- **Refused:** listen with `socket.on('error', ...)`; the data is `{message: 'Unauthorized'}` or `{message: 'Service unavailable'}`. Do not use `onError` or `onConnectError`: they do not get it. The client closes and does not retry. On `Unauthorized`, don't retry. On `Service unavailable`, retry later, with a growing delay, on a new socket.
- **Dropped:** a `signIn` sent on a replaced token ends in `disconnect` (`io server disconnect`), with no retry.
- **Sign-out or new token:** `dispose()` the socket and drop the reference. Open a new one for the new token.

### The installed app

It connects at start with no token (`bootstrap.dart`), so it is refused. Run with its client version (`socket_io_client` 3.0.2) against a local stub: one attempt, no retry in 20 seconds, and `emit` still returns. The app only listens for `signIn`, so nothing is shown. What it emits afterwards is held in memory and never sent, a little more with each saved transaction or budget until it restarts. It loses the instant sign-out; the API still refuses a replaced token on every request.

### Checks

Node 22: 191 of 191 tests pass, build passes, typecheck shows only the two old e2e errors.

The tests are sensitive to load. One full run had two failures, and three suites run at once fail many, mostly on Jest's 5 second timeout, in old specs too. Five runs in a row then passed.

### Open questions

- Outside the socket, debug logs in `transaction.service.ts` and `budget.service.ts` print the signed-in user, `tokenId` included.

## Review (1 Jan 2027)

Approved. Checking the session again on each `signIn` is right. 191 tests, build typecheck: confirmed. The app follows the contract above. Logs are task 006.
