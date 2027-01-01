# 006: Keep personal data out of the logs

Status: Ready

## Why

Some debug logs still print the whole signed-in user with their `tokenId`, request bodies with amounts and notes, push tokens, and full replies from other services. Anyone who can read the host's logs can read these.

## What to do

Go through every `logger` call in `src`, starting with `transaction.service.ts`, `budget.service.ts`, `updateUserFcmTokenAsync` in `auth.service.ts`, `sendFcmNotication`, `proxy-http.service.ts` and the query log in `auth.middleware.ts`.

- Log ids, never a whole user, token payload, request body or query.
- Never log a `tokenId`, push token, email, phone number, name, amount, note, or another service's reply. For a reply, the status is enough.
- On errors, log the message. Leave out objects that carry the request, such as an axios error.
- In `HttpExceptionFilter`, leave out request bodies and queries on every route. Keep the method, path without its query, status and message.
- Don't change what any route does or returns.

## Tests

- creating a transaction and a budget, and updating a push token, log none of the above
- an error through `HttpExceptionFilter` logs no body, query or header secret
- a failed call through `ProxyHttpService` logs no key or reply body

Run the suites one after another if the machine is busy; they time out under load.

## Done when

All unit tests, the build and the typecheck pass, apart from the two old e2e type errors.
