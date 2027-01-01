# Tasks

Each file here is one unit of work for Claude Code. Tasks run in order, each in a fresh session (`/clear`).

## Workflow

1. Samuel gives Claude Code one task: "Do task docs/tasks/NNN-name.md, then report back."
2. Claude Code builds it, appends `## Completion notes` to the task file and sets `Status: Done (pending review)`.
3. The reviewer checks the code against the task, then sets `Status: Approved` or adds a `## Review` section with changes.
4. Samuel commits and pushes. Claude Code does not commit, push or deploy.

While building, run only the tests you touch. Run the full unit tests, typecheck and build once, at the end.
Never start the API against the live database: its timers create transactions and invoices. Use stand-ins in tests.
Never print values from `.env`.

Keep the report short: what changed, check results, deviations from the task, open questions.

## Task list

| #   | Task                                                      | Status  |
| --- | --------------------------------------------------------- | ------- |
| 001 | [Enforce sign-in codes for app users](001-enforce-user-codes.md) | Approved |
| 002 | [Remove the unused Google OAuth setup](002-remove-google-oauth-setup.md) | Approved |
| 003 | [Send email through Resend](003-resend-email.md) | Approved |
| 004 | [Accept only known callers](004-known-callers.md) | Approved |
| 005 | [Sign-in on the socket](005-sign-in-socket.md) | Approved |
| 006 | [Keep personal data out of the logs](006-log-clean-up.md) | Approved |

## Decisions

- 1 Jan 2027: app users' codes stay on email. SMS is expensive and we can only support it in Ghana. LetsFish is only for admin console codes.
