import { Logger } from '@nestjs/common';
import { RESEND_URL, MailService } from 'src/services/mail.service';
import { codeEmail } from 'src/utils/code-email';

const KEY = 're_test_SecretKey';
const TO = 'ama.mensah@example.com';
const CODE = '482913';
const ENV = ['ResendApiKey', 'EmailFrom', 'EmailReplyTo'] as const;

let fetchMock: jest.SpyInstance;
let logs: { level: string; line: string }[];
const saved = ENV.map((name) => process.env[name]);

beforeEach(() => {
  jest.useFakeTimers();
  process.env.ResendApiKey = ` ${KEY} `;
  process.env.EmailFrom = 'IE Tracker <no-reply@example.com>';
  process.env.EmailReplyTo = '';
  // Nothing may reach Resend: every test goes through this.
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async () => ok());
  logs = [];
  for (const level of ['log', 'error', 'warn', 'debug', 'verbose'] as const) {
    jest
      .spyOn(Logger.prototype, level)
      .mockImplementation(
        (...args: unknown[]) =>
          void logs.push({ level, line: JSON.stringify(args) }),
      );
  }
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  ENV.forEach((name, i) => {
    if (saved[i] === undefined) delete process.env[name];
    else process.env[name] = saved[i];
  });
});

const ok = () => new Response('{"id":"e1"}', { status: 200 });
const refused = (status: number, message = 'nope') =>
  new Response(JSON.stringify({ name: 'some_error', message }), { status });

async function send(request = codeEmail(TO, CODE), mail = new MailService()) {
  const sending = mail.sendEmail(request);
  await jest.runAllTimersAsync();
  await expect(sending).resolves.toBeUndefined();
}

const call = (i = 0) => fetchMock.mock.calls[i][1] as any;
const of = (level: string) => logs.filter((l) => l.level === level);
const everything = () => logs.map((l) => l.line).join('\n');

function expectNothingSecret() {
  const email = codeEmail(TO, CODE);
  for (const secret of [KEY, CODE, TO, 'ama.mensah', email.text]) {
    expect(everything()).not.toContain(secret);
  }
}

it('posts the email with a key and a 10 second timeout', async () => {
  const timeout = jest.spyOn(AbortSignal, 'timeout');
  const email = codeEmail(TO, CODE);
  await send(email);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe(RESEND_URL);
  expect(RESEND_URL).toBe('https://api.resend.com/emails');
  expect(call().method).toBe('POST');
  expect(call().headers).toEqual({
    Authorization: `Bearer ${KEY}`,
    'Content-Type': 'application/json',
    'Idempotency-Key': expect.stringMatching(/^[0-9a-f-]{36}$/),
  });
  expect(timeout).toHaveBeenCalledWith(10_000);
  expect(call().signal).toBeInstanceOf(AbortSignal);
  expect(JSON.parse(call().body)).toEqual({
    from: 'IE Tracker <no-reply@example.com>',
    to: TO,
    subject: 'Your IE Tracker code',
    text: `${CODE} is your IE Tracker code. It expires in 10 minutes. Don't share it with anyone. If you didn't ask for it, you can ignore this email.`,
    html: email.html,
  });
  expect(of('log')[0].line).toContain('to example.com');
  expectNothingSecret();
});

it('leaves out an empty html and adds reply_to when set', async () => {
  process.env.EmailReplyTo = 'help@example.com';
  await send({ to: TO, subject: 'Hello', text: 'Hi', html: '' });
  const body = JSON.parse(call().body);
  expect(body).not.toHaveProperty('html');
  expect(body.reply_to).toBe('help@example.com');
});

it.each([429, 500])('retries %i once, after 1 second', async (status) => {
  fetchMock.mockImplementation(async () => refused(status));
  const sending = new MailService().sendEmail(codeEmail(TO, CODE));
  await jest.advanceTimersByTimeAsync(999);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  await sending;
  await jest.runAllTimersAsync();

  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(call(1).headers['Idempotency-Key']).toBe(
    call(0).headers['Idempotency-Key'],
  );
  expect(of('error')).toHaveLength(1);
  expect(of('error')[0].line).toContain(`HTTP ${status}`);
});

it('reports a retry that got through as sent', async () => {
  fetchMock.mockImplementationOnce(async () => refused(500));
  await send();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(of('error')).toHaveLength(0);
  expect(of('log')).toHaveLength(1);
});

it('gives each email its own idempotency key', async () => {
  await send();
  await send();
  expect(call(1).headers['Idempotency-Key']).not.toBe(
    call(0).headers['Idempotency-Key'],
  );
});

it.each([401, 422])('does not retry or throw on %i', async (status) => {
  fetchMock.mockImplementation(async () => refused(status, 'not allowed'));
  await send();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(of('error')[0].line).toContain(`HTTP ${status} some_error`);
  expect(of('error')[0].line).not.toContain('not allowed');
});

it.each([
  [new DOMException('slow', 'TimeoutError'), 'no answer in 10 seconds'],
  [new TypeError(`Bearer ${KEY} is invalid`), 'request failed'],
])('does not throw when fetch fails: %s', async (error, reason) => {
  fetchMock.mockRejectedValue(error);
  await send();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(of('error')[0].line).toContain(reason);
  expectNothingSecret();
});

it.each(['ResendApiKey', 'EmailFrom'])(
  'without %s: one warning, no request, no email text',
  async (name) => {
    process.env[name] = '  ';
    const mail = new MailService();
    await send(codeEmail(TO, CODE), mail);
    await send(codeEmail(TO, CODE), mail);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(of('warn')).toHaveLength(1);
    expect(of('warn')[0].line).toContain(name);
    expect(of('error')).toHaveLength(2);
    expect(of('error')[0].line).toContain(name);
    expectNothingSecret();
  },
);

it.each([
  `bad ${TO}`,
  'Validation_Error',
  'error 500',
  'a'.repeat(41),
  ['validation_error'],
  undefined,
])('leaves out a name that is not a plain word: %p', async (name) => {
  fetchMock.mockImplementation(
    async () => new Response(JSON.stringify({ name }), { status: 403 }),
  );
  await send();
  expect(of('error')[0].line).toMatch(/: HTTP 403"\]$/);
});

it('logs nothing of what Resend says', async () => {
  const email = codeEmail(TO, CODE);
  fetchMock.mockImplementation(async () =>
    refused(
      422,
      `key ${KEY} to ${TO} (${TO.toUpperCase()}) code "${CODE}": ${email.text} ${email.html}`,
    ),
  );
  await send(email);
  expect(of('error')[0].line).toContain('HTTP 422');
  expect(everything().toLowerCase()).not.toContain(TO);
  expectNothingSecret();
});
