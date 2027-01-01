# 003: Send email through Resend

Status: Approved

## Why

Every app user's sign-in and reset code goes by email, so email has to be dependable. It is sent from a personal Gmail account today, and the address is written into `src/services/mail.service.ts`. Samuel has set up Resend with a verified domain.

LiveArch already does this. Follow `apps/api/src/providers/email/resend-email-sender.ts` in `/Users/bhills/Desktop/Projects/LiveArchProject`, read only. If you can't read it, this file is enough.

## What to build

### 1. Settings

In `src/configuration/index.ts`, trimmed:

- `ResendApiKey`: required
- `EmailFrom`: required, for example `IE Tracker <no-reply@example.com>`
- `EmailReplyTo`: optional

Remove `emailUsername` and `emailPassword`. Do not read, print or edit `.env`; Samuel adds the values.

If a required value is missing, the API still starts and logs one clear warning naming the missing variable. Each send then logs an error and nothing goes out. Never fall back to Gmail. Never write an email's text to the log, in development either.

### 2. Sending

`MailService.sendEmail(request)` keeps its signature, so its callers don't change:

- `POST https://api.resend.com/emails` with `from`, `to`, `subject`, `text`, `html` and, when set, `reply_to`. Leave out `html` when it is empty: code emails send an empty one today.
- Bearer key and a 10 second timeout, using the built-in `fetch`. Add no package.
- Retry once after 1 second, for HTTP 429 and 5xx only. Send one `Idempotency-Key` for both tries, so the email can't go out twice.
- It still never throws to its caller.
- Log the subject, the recipient's domain and the result. On failure add the status and Resend's reason, with the recipient's address and the email text removed. Never log the key, the code or the full address.

Remove `nodemailer` and `@types/nodemailer` with `npm uninstall`. Change no other version.

### 3. The code email

- Rename `smsNotificationActor` to `codeEmailActor`, since it sends email. `sendSmsNotification` (LetsFish, console codes) stays as it is.
- Subject: `Your IE Tracker code`.
- Text: `{code} is your IE Tracker code. It expires in 10 minutes. Don't share it with anyone. If you didn't ask for it, you can ignore this email.`
- Plain, short HTML with the same words and the code in large type on a light background. No images or links.

### 4. Node version

Add `.nvmrc` containing `22`, and `"engines": { "node": "22.x" }` in `package.json`. The API doesn't start on Node 26 because of an old JWT dependency. Skip whichever is already there.

## Not in this task

- New wording for billing and recurring transaction emails.
- Attachments, or tracking delivery.
- SMS for app users: decided against.

## Tests

With a stand-in for `fetch`; nothing may reach Resend:

- the request has the right address, headers and body, with `html` left out when empty
- 429 and 500 retry once with the same idempotency key; 401 and 422 don't retry
- a timeout and a refused send don't throw
- missing settings: no request, an error that names the variable, no email text
- no log holds the key, a code or the recipient's full address, even if Resend repeats them in its error

Update `test/user-auth.spec.ts` for the new sender and wording.

## Done when

- All unit tests, the build and the typecheck pass, apart from the two old e2e type errors.
- `grep -rni "nodemailer\\|gmail" src package.json` finds only the app review account in `auth.service.ts`.
- The report lists the variables Samuel has to set and the ones he can delete.

## Completion notes

### What changed

- `mail.service.ts` sends through Resend with `fetch`, as described. It never logs a fetch error's message, which can quote the key. Runs of 4 or more digits are hidden in Resend's reason, so a code repeated alone can't be logged.
- `smsNotificationActor` is now `codeEmailActor` and takes `{ to, code }`. The subject, text and HTML are in `src/utils/code-email.ts`, which replaces `accountVerificationMessage`. `SendSmsRequest` became `CodeEmailRequest`.
- `emailNotificationActor` logged the whole request (address and text). It no longer does.
- `npm uninstall nodemailer @types/nodemailer`. No other version changed.
- Added `.nvmrc` and `engines`. New tests in `test/mail.service.spec.ts`; `test/user-auth.spec.ts` updated.

### Variables

- Set: `ResendApiKey`, `EmailFrom`. Optional: `EmailReplyTo`.
- Delete: `EmailUserName`, `EmailPassword`.

### Checks

Node 22: 158 of 158 tests pass, build passes, typecheck shows only the old e2e errors. The search for `nodemailer` and `gmail` finds only the app review account. The API was not started and nothing was sent to Resend.

### Open questions

- None on the code. A real send is still untried.

## Review (1 Jan 2027)

Approved. Sending, the single retry, the missing-settings case and the log clean-up match the spec. 158 tests, build typecheck: confirmed. Still to do by hand: one real send, then sign up, sign in and forgot password in the app.
