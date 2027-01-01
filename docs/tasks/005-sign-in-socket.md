# 005: Sign-in on the socket

Status: Ready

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
