# 006: Keep personal data out of the logs

Status: Approved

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

## Completion notes

### What changed

- Every `logger` call in `src` was checked. They log ids or nothing; users, requests, filters, actor messages, documents, replies and push tokens are gone. The query log in `auth.middleware.ts` and the value logs in the two validation decorators are removed.
- New `src/utils/log.ts`: `errorSummary(error)` is what failures log, never the error object. A reply gives its status; a database error gives its name and code; addresses, phone numbers, URL queries and quoted JSON are removed from other messages.
- `HttpExceptionFilter` logs one line: method, path without query, status, message. No body, query or headers. Responses are unchanged.
- Tests in `test/log-clean-up.spec.ts`. Three older specs expected the previous log text and were updated.

### Deviations

- Error logs no longer carry a stack trace, and database errors no longer carry their message, which can quote the record.
- A failed email logs Resend's status only. Resend's reason (for example, an unverified domain) has to be read in Resend's dashboard. A failed text likewise logs no LetsFish reference.

### Checks

Node 22: 208 of 208 tests pass, build passes, typecheck shows only the two old e2e errors. On Node 26 (the shell's default here) some suites don't load.

### Open questions

- Outside production, with SMS not set up, the console sign-in code is still logged so that local sign-in works. Keep it?

## Review (1 Jan 2027)

The clean-up is right: 208 tests, build typecheck: confirmed. The spec went too far in two places and would leave production failures hard to trace. Put back just enough:

### 1. Where an unexpected error came from

In `errorSummary`, for errors that are not an `HttpException` or another service's reply, add where it was thrown: the first 3 stack frames from our own code (skip `node_modules` and `node:`), as function, file and line only. Never the stack's first lines, which repeat the message, including when the message itself has several lines. Database errors get the frames too, still without their message.

### 2. Why an email failed

Log Resend's `name` field beside the status, for example `HTTP 403 validation_error`, only when it matches `^[a-z_]{1,40}$`. Never its `message`.

### Tests

- an unexpected error logs its frames and none of a multi-line message that holds an email and an amount
- a database error logs frames and no values
- Resend's `name` is logged; a `name` holding anything else is left out

### Answer to the open question

Keep logging the console code locally. It happens only outside production with no SMS set up.

Append `## Completion notes, round 2` and set the status back to `Done (pending review)`.

## Completion notes, round 2

### What changed

- `errorSummary` adds up to 3 frames of our own code (function, file, line) to every failure that is not an `HttpException` or a service's reply, database errors included. Only files under `src` (`dist` once built) count, and the message is cut from the stack first.
- A failed email logs Resend's `name` beside the status when it matches `^[a-z_]{1,40}$`. Never its `message`.
- The console code is still logged locally.

### Decision (Samuel)

An unexpected error now logs its name, code and frames, not its message, so the multi-line test holds: redaction could not remove an amount. `HttpException` messages and our own strings are still logged.

### Limit: some database errors have no frames

Tried against a throwaway local MongoDB: a duplicate key on create logged `MongoServerError 11000` with no frames, also with a stack limit of 30. The stack from that write holds none of our code, so the frames test uses a made-up stack. The log call's own text and ids say which operation failed. Getting the line would mean capturing the caller in each repository; not done.

### Checks

Node 22: 221 of 221 tests pass in two full runs, build passes, typecheck shows only the two old e2e errors. One earlier full run had one failure: `register gives a signup token, and resend keeps the purpose` got 401 for 200 in `test/user-auth.spec.ts`. Cause not investigated.

## Review, round 2 (1 Jan 2027)

Approved. Dropping unexpected messages is right, and database errors without frames are accepted: the line still names the operation. 221 tests, build typecheck: confirmed.

The one failure looks like the test, not the API. The `code()` helper in `test/user-auth.spec.ts` waits a fixed 20 ms, then reads the latest email. On a busy machine the second email isn't there yet, so the test sends the first code, which the API rightly refuses with 401. Fix before committing: wait until an email arrives that hasn't been read.
