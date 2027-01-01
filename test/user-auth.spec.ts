// Before anything reads the configuration: no real secret or database.
process.env.JwtSecret = 'test-secret';
process.env.DbConnectionString = 'mongodb://127.0.0.1:1/never-used';
process.env.ResendApiKey = 're_test';
process.env.EmailFrom = 'IE Tracker <no-reply@example.com>';

import {
  Controller,
  Get,
  INestApplication,
  Logger,
  MiddlewareConsumer,
  Module,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { spawnStateless, start } from 'nact';
import request from 'supertest';
import { NotificationsActor } from 'src/actors/notification.actor';
import { AuthController } from 'src/controllers/auth.controller';
import { HttpExceptionFilter } from 'src/middleware/http.exception.filter';
import { AppModule } from 'src/modules/app.module';
import { JwtAuthGuard } from 'src/providers/jwt-auth..guard';
import { JwtStrategy } from 'src/providers/jwt.strategy';
import { PendingJwtStrategy } from 'src/providers/pending-jwt.strategy';
import { UserRepository } from 'src/repositories/user.repository';
import { AuthService } from 'src/services/auth.service';
import { BillingCycleService } from 'src/services/billing-cycle.service';
import { MailService } from 'src/services/mail.service';
import { hashPassword } from 'src/utils';
import { withoutPrivateFields } from 'src/utils/privacy';
import { model } from './support/fake-model';

const PASSWORD = 'Old-Passw0rd!';
const NEW_PASSWORD = 'New-Passw0rd!';
const EMAIL = 'ama@example.com';
const MINUTE = 60 * 1000;
const SERVER_ONLY = [
  'verificationCodeHash',
  'otpPurpose',
  'otpAttempts',
  'lastOtpSentAt',
  'otpWindowStartedAt',
  'otpSendsInWindow',
  'resetAllowedUntil',
  'resetCodeHash',
  'resetCodeExpiresAt',
  'resetCodeAttempts',
  'resetCodeLastSentAt',
  'resetCodeWindowStartedAt',
  'resetCodeSendsInWindow',
];

/// A guarded route that no middleware covers.
@Controller('api/admin/probe')
class ProbeController {
  @Get()
  @UseGuards(JwtAuthGuard)
  get() {
    return { ok: true };
  }
}

let passwordHash: string;
let app: INestApplication;
let logged: unknown[][];

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
});

beforeEach(() => {
  logged = [];
  for (const level of ['log', 'error', 'warn', 'debug', 'verbose'] as const) {
    jest
      .spyOn(Logger.prototype, level)
      .mockImplementation((...args: unknown[]) => void logged.push(args));
  }
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  jest.restoreAllMocks();
});

/// Mongoose hands out copies, which matters when requests run side by side.
function userModel(rows: any[]) {
  const store = model(rows);
  const findOne = store.findOne;
  store.findOne = (q: any) => {
    const copy = async () => {
      const row = await findOne(q).lean();
      return row ? { ...row } : null;
    };
    return { lean: copy } as any;
  };
  return store;
}

async function setup(over: Record<string, unknown> = {}) {
  const users = userModel([
    {
      id: 'u1',
      email: EMAIL,
      password: passwordHash,
      firstName: 'Ama',
      tokenId: 't1',
      authenticated: true,
      status: 'Active',
      currency: 'GHS',
      ...over,
    },
  ]);
  const row = users.rows[0];
  const jwt = new JwtService({
    secret: 'test-secret',
    signOptions: { expiresIn: '1h' },
  });

  const mails: string[] = [];
  // Stands in for Resend; supertest doesn't use `fetch`.
  const resend = jest
    .spyOn(global, 'fetch')
    .mockImplementation(async (_url, init) => {
      mails.push(JSON.parse(init.body as string).text);
      return new Response('{"id":"m1"}', { status: 200 });
    });
  const mail = new MailService();
  const notifications = new NotificationsActor({} as any, {} as any, mail);
  const invoiceActor = {
    setupSubscriptionForNewUser: spawnStateless(start(), () => {}),
  };
  const repository = new UserRepository(users as any, invoiceActor as any);
  const service = new AuthService(
    jwt,
    users as any,
    repository,
    notifications,
    {} as any,
    { getUserActiveSubscription: async () => ({ data: null }) } as any,
    invoiceActor as any,
  );

  @Module({
    imports: [JwtModule.register({ global: true, secret: 'test-secret' })],
    controllers: [AuthController, ProbeController],
    providers: [
      JwtStrategy,
      PendingJwtStrategy,
      { provide: AuthService, useValue: service },
      { provide: UserRepository, useValue: repository },
      {
        provide: BillingCycleService,
        useValue: {
          access: async () => ({
            subscription: { maxNumberOfTransactions: 0 },
          }),
        },
      },
    ],
  })
  class TestModule {
    // The app's own middleware, with the same routes left out.
    configure(consumer: MiddlewareConsumer) {
      AppModule.prototype.configure.call(this, consumer);
    }
  }

  const ref = await Test.createTestingModule({
    imports: [TestModule],
  }).compile();
  app = ref.createNestApplication();
  app.useGlobalPipes(new ValidationPipe());
  app.useGlobalFilters(new HttpExceptionFilter());
  await app.init();

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  /// The code in the latest email, once the actor has sent it.
  const code = async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return /^(\d{6}) is your IE Tracker code\./.exec(
      mails[mails.length - 1],
    )[1];
  };
  const api = {
    login: () =>
      http()
        .post('/api/authentication/login')
        .send({ email: EMAIL, password: PASSWORD }),
    forgot: () =>
      http()
        .patch('/api/authentication/forgot-password')
        .send({ email: EMAIL }),
    verify: (token: string, value: string) =>
      http()
        .patch('/api/authentication/otp-verify')
        .set(bearer(token))
        .send({ code: value, fcmToken: 'f1' }),
    resend: (token: string) =>
      http().post('/api/authentication/otp-resend').set(bearer(token)),
    reset: (token: string) =>
      http()
        .patch('/api/authentication/reset-password')
        .set(bearer(token))
        .send({ password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }),
    profile: (token: string) =>
      http().get('/api/authentication/profile').set(bearer(token)),
    probe: (token: string) => http().get('/api/admin/probe').set(bearer(token)),
  };
  const session = (tokenId = row.tokenId) =>
    jwt.sign({ id: 'u1', email: EMAIL, tokenId });
  const auth = (pending: 'login' | 'signup' | 'reset') => ({
    id: 'u1',
    email: EMAIL,
    phoneNumber: null,
    pending,
  });

  return {
    users,
    row,
    repository,
    service,
    jwt,
    mails,
    resend,
    code,
    api,
    http,
    session,
    auth,
  };
}

const wrong = (code: string) => (code === '000000' ? '111111' : '000000');
const later = (now: Date, ms: number) => new Date(now.getTime() + ms);

describe('pending tokens', () => {
  it('login gives a token that only verifies or resends', async () => {
    const { api, jwt } = await setup();
    const res = await api.login();
    expect(res.status).toBe(200);
    // The app goes to its code screen on this.
    expect(res.body.data.user.authenticated).toBe(false);
    expect(res.body.data.user.tokenId).toBeNull();
    const token = res.body.data.token;
    const claims = jwt.decode(token) as any;
    expect(claims.pending).toBe('login');
    expect(claims.exp - claims.iat).toBe(30 * 60);

    expect((await api.profile(token)).status).toBe(401);
    expect((await api.reset(token)).status).toBe(401);
    // Refused by the guard too, where no middleware looks.
    expect((await api.probe(token)).status).toBe(401);
  });

  it('a session token is refused by otp-verify and otp-resend', async () => {
    const { api, session } = await setup();
    expect((await api.probe(session())).status).toBe(200);
    expect((await api.verify(session(), '123456')).status).toBe(401);
    expect((await api.resend(session())).status).toBe(401);
  });

  it('register gives a signup token, and resend keeps the purpose', async () => {
    const { http, jwt, users, api, code } = await setup();
    const res = await http().post('/api/authentication/register').send({
      email: 'kofi@example.com',
      password: PASSWORD,
      firstName: 'Kofi',
      lastName: 'Boateng',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.user.authenticated).toBe(false);
    expect((jwt.decode(res.body.data.token) as any).pending).toBe('signup');
    const created = users.rows[1];
    expect(created.verificationCode).toBeUndefined();
    expect(created.verificationCodeHash).not.toContain(await code());

    created.lastOtpSentAt = null;
    const again = await api.resend(res.body.data.token);
    expect(again.status).toBe(200);
    expect((jwt.decode(again.body.data.token) as any).pending).toBe('signup');
    const done = await api.verify(again.body.data.token, await code());
    expect(done.status).toBe(200);
    expect(done.body.data.user.authenticated).toBe(true);
    expect((await api.profile(done.body.data.token)).status).toBe(200);
  });

  it('asking for a code leaves an existing session working', async () => {
    const { api, session, row } = await setup();
    const token = session();
    const login = await api.login();
    expect((await api.profile(token)).status).toBe(200);
    row.lastOtpSentAt = null;
    expect((await api.resend(login.body.data.token)).status).toBe(200);
    row.lastOtpSentAt = null;
    expect((await api.forgot()).status).toBe(200);
    expect((await api.profile(token)).status).toBe(200);
    expect(row).toMatchObject({ tokenId: 't1', authenticated: true });
  });

  it('the app review account still needs no code', async () => {
    const email = 'incomeexpense.montrac@gmail.com';
    const { http, api, mails, jwt } = await setup({ email });
    const res = await http()
      .post('/api/authentication/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.data.user.authenticated).toBe(true);
    expect((jwt.decode(res.body.data.token) as any).pending).toBeUndefined();
    expect((await api.profile(res.body.data.token)).status).toBe(200);
    expect(mails).toHaveLength(0);
  });
});

describe('forgot password', () => {
  it('goes: code, verify, reset', async () => {
    const { api, code, row, session } = await setup({
      verificationCode: '999999',
    });
    const oldSession = session();
    const asked = await api.forgot();
    expect(asked.status).toBe(200);
    expect(asked.body.data.user).toMatchObject({
      authenticated: false,
      resetPassword: true,
    });
    expect(row.verificationCode).toBeUndefined();
    const pending = asked.body.data.token;
    expect((await api.reset(pending)).status).toBe(401);

    const verified = await api.verify(pending, await code());
    expect(verified.status).toBe(200);
    expect(verified.body.data.user).toMatchObject({
      authenticated: true,
      resetPassword: true,
    });
    expect((await api.probe(verified.body.data.token)).status).toBe(200);
    expect((await api.profile(oldSession)).status).toBe(401);

    const done = await api.reset(verified.body.data.token);
    expect(done.status).toBe(200);
    expect(done.body.data.user.resetPassword).toBe(false);
    expect((await api.profile(verified.body.data.token)).status).toBe(401);
    expect((await api.profile(done.body.data.token)).status).toBe(200);
    // The window closed with the reset.
    expect((await api.reset(done.body.data.token)).status).toBe(403);
  });

  it('answers whatever token comes with it', async () => {
    const { api, http, row, session } = await setup();
    const pending = (await api.login()).body.data.token;
    const old = session('replaced');
    for (const header of [
      `Bearer ${pending}`,
      `Bearer ${old}`,
      'Bearer null',
      undefined,
    ]) {
      row.resetCodeLastSentAt = null;
      const req = http()
        .patch('/api/authentication/forgot-password')
        .send({ email: EMAIL });
      const res = await (header ? req.set('Authorization', header) : req);
      expect(res.status).toBe(200);
    }
    // reset-password is still covered.
    expect((await api.reset(old)).status).toBe(401);
  });

  it('says nothing about the account, in the reply or its token', async () => {
    const profile = {
      lastName: 'Mensah',
      phoneNumber: '233241234567',
      picture: 'https://example.com/ama.jpg',
      currency: 'GHS',
      role: 'User',
    };
    const { api, row, jwt } = await setup(profile);
    const first = await api.forgot();
    row.resetCodeLastSentAt = null;
    const second = await api.resend(first.body.data.token);
    for (const res of [first, second]) {
      expect(res.status).toBe(200);
      expect(res.body.data.user).toEqual({
        email: EMAIL,
        isLoggedIn: false,
        authenticated: false,
        resetPassword: true,
        otpExpiryTime: expect.any(String),
      });
      const claims = jwt.decode(res.body.data.token) as any;
      expect(Object.keys(claims).sort()).toEqual([
        'email',
        'exp',
        'iat',
        'pending',
      ]);
      const text = JSON.stringify([res.body, claims]);
      for (const value of ['u1', 'Ama', ...Object.values(profile)]) {
        expect(text).not.toContain(`"${value}"`);
      }
    }
  });

  it('clears both codes when the password is reset', async () => {
    const { api, code, row } = await setup();
    const login = (await api.login()).body.data.token;
    const loginCode = await code();
    const reset = (await api.forgot()).body.data.token;
    const verified = await api.verify(reset, await code());
    expect((await api.reset(verified.body.data.token)).status).toBe(200);
    expect(row.verificationCodeHash).toBeNull();
    expect(row.resetCodeHash).toBeNull();
    expect((await api.verify(login, loginCode)).status).toBe(401);
  });

  it('refuses a reset without a verified code', async () => {
    const { api, session, row } = await setup();
    expect((await api.reset(session())).status).toBe(403);
    expect(row.password).toBe(passwordHash);
  });

  it('refuses a reset after the 10 minute window', async () => {
    const { service, code, auth } = await setup();
    const now = new Date();
    await service.forgotPassword(EMAIL, now);
    await service.verifyOtpCode(
      { code: await code(), fcmToken: null },
      auth('reset'),
      now,
    );
    const body = { password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD };
    const late = later(now, 10 * MINUTE);
    expect((await service.resetPassword(body, auth('reset'), late)).code).toBe(
      403,
    );
  });
});

describe('codes', () => {
  async function asked() {
    const ctx = await setup();
    const now = new Date();
    await ctx.service.login({ email: EMAIL, password: PASSWORD }, now);
    const code = await ctx.code();
    const verify = (value: string, at = now, purpose = 'login' as const) =>
      ctx.service.verifyOtpCode(
        { code: value, fcmToken: null },
        ctx.auth(purpose),
        at,
      );
    return { ...ctx, now, sent: code, verify };
  }

  it('is thrown away after 5 wrong guesses', async () => {
    const { verify, sent, row } = await asked();
    for (let i = 0; i < 4; i++) {
      expect((await verify(wrong(sent))).message).toBe(
        'Invalid verification code',
      );
    }
    expect((await verify(wrong(sent))).message).toMatch(/Too many wrong codes/);
    expect((await verify(sent)).code).toBe(401);
    expect(row.verificationCodeHash).toBeNull();
  });

  it('gives parallel requests no extra guesses', async () => {
    const { verify, sent } = await asked();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => verify(wrong(sent))),
    );
    expect(
      results.filter((r) => r.message === 'Invalid verification code'),
    ).toHaveLength(4);
    expect((await verify(sent)).code).toBe(401);
  });

  it('lasts 10 minutes', async () => {
    const first = await asked();
    const at = (ms: number) => later(first.now, ms);
    expect((await first.verify(first.sent, at(10 * MINUTE - 1))).code).toBe(
      200,
    );
    await app.close();
    const second = await asked();
    expect(
      (await second.verify(second.sent, later(second.now, 10 * MINUTE)))
        .message,
    ).toBe('Verification code has expired');
  });

  it('works once, even when sent twice at the same moment', async () => {
    const { verify, sent } = await asked();
    const results = await Promise.all([verify(sent), verify(sent)]);
    expect(results.map((r) => r.code).sort()).toEqual([200, 401]);
    expect((await verify(sent)).code).toBe(401);
  });

  it('works only for the purpose it was sent for', async () => {
    const { verify, sent, service, auth, now, code, row } = await asked();
    const as = (purpose: 'signup' | 'reset', value: string) =>
      service.verifyOtpCode(
        { code: value, fcmToken: null },
        auth(purpose),
        now,
      );
    expect((await as('reset', sent)).code).toBe(401);
    expect((await as('signup', sent)).code).toBe(401);
    expect((await verify(sent)).code).toBe(200);

    row.lastOtpSentAt = null;
    await service.forgotPassword(EMAIL, now);
    expect((await verify(await code())).code).toBe(401);
  });

  it('is sent once a minute and 5 times an hour, else 429', async () => {
    const { api, row, mails, code } = await setup();
    const first = await api.login();
    const token = first.body.data.token;
    for (const res of [await api.resend(token), await api.login()]) {
      expect(res.status).toBe(429);
      expect(res.body.message).toMatch(
        /^Wait \d+s before asking for another code\.$/,
      );
    }
    for (let i = 0; i < 4; i++) {
      row.lastOtpSentAt = new Date(Date.now() - MINUTE);
      expect((await api.resend(token)).status).toBe(200);
    }
    row.lastOtpSentAt = new Date(Date.now() - MINUTE);
    const sixth = await api.resend(token);
    expect(sixth.status).toBe(429);
    expect(sixth.body.message).toBe('Too many codes. Try again in an hour.');
    await code();
    expect(mails).toHaveLength(5);

    row.otpWindowStartedAt = new Date(Date.now() - 61 * MINUTE);
    expect((await api.resend(token)).status).toBe(200);
  });

  it('is sent once when asked for in parallel', async () => {
    const { service, mails, code } = await setup();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => service.forgotPassword(EMAIL)),
    );
    expect(results.filter((r) => r.code === 200)).toHaveLength(1);
    expect(results.filter((r) => r.code === 429)).toHaveLength(4);
    await code();
    expect(mails).toHaveLength(1);
  });
});

describe('reset codes and sign-in codes', () => {
  it('5 reset sends leave login working', async () => {
    const { api, row, code } = await setup();
    for (let i = 0; i < 5; i++) {
      row.resetCodeLastSentAt = null;
      expect((await api.forgot()).status).toBe(200);
    }
    row.resetCodeLastSentAt = null;
    expect((await api.forgot()).status).toBe(429);

    const login = await api.login();
    expect(login.status).toBe(200);
    const done = await api.verify(login.body.data.token, await code());
    expect(done.status).toBe(200);
  });

  it('asking for a reset code leaves a login code valid', async () => {
    const { api, code } = await setup();
    const login = (await api.login()).body.data.token;
    const loginCode = await code();
    expect((await api.forgot()).status).toBe(200);
    expect((await api.verify(login, loginCode)).status).toBe(200);
  });

  it('each counts its own wrong guesses', async () => {
    const { api, code, row } = await setup();
    const login = (await api.login()).body.data.token;
    const loginCode = await code();
    const reset = (await api.forgot()).body.data.token;
    const resetCode = await code();

    for (let i = 0; i < 5; i++) await api.verify(reset, wrong(resetCode));
    expect(row.resetCodeHash).toBeNull();
    expect(row.otpAttempts).toBe(0);

    for (let i = 0; i < 4; i++) await api.verify(login, wrong(loginCode));
    expect((await api.verify(login, loginCode)).status).toBe(200);
  });
});

describe('tokens already issued', () => {
  it('refuses one for a user who never entered a code', async () => {
    const { api, session } = await setup({ authenticated: false });
    expect((await api.profile(session())).status).toBe(401);
  });

  it('allows one for an older user with no `authenticated`', async () => {
    const { api, session } = await setup({ authenticated: undefined });
    expect((await api.profile(session())).status).toBe(200);
  });

  it('refuses an invalid one with 401', async () => {
    const { api } = await setup();
    expect((await api.profile('not-a-token')).status).toBe(401);
  });

  it('answers 503 when AuthMiddleware cannot reach the database', async () => {
    const { api, session, repository } = await setup();
    const spy = jest
      .spyOn(repository, 'getByIdAsync')
      .mockRejectedValue(new Error('database down'));
    const res = await api.profile(session());
    expect(spy).toHaveBeenCalled();
    expect(res.status).toBe(503);
    expect(res.body.data).toBeUndefined();
  });

  it('answers 503, not 401, when the plan check cannot', async () => {
    const { api, session, users } = await setup();
    const token = session();
    users.findOne = () => {
      throw new Error('database down');
    };
    expect((await api.profile(token)).status).toBe(503);
  });
});

describe('secrets', () => {
  it('no response or log contains a code or token', async () => {
    const { api, code, row, resend, mails } = await setup();
    const codes: string[] = [];
    const tokens: string[] = [];
    const responses: unknown[] = [];
    const keep = (res: any) => {
      responses.push(res.body);
      if (res.body.data?.token) tokens.push(res.body.data.token);
      return res;
    };

    const asked = keep(await api.forgot());
    const token = asked.body.data.token;
    codes.push(await code());
    row.resetCodeLastSentAt = null;
    expect(keep(await api.resend(token)).status).toBe(200);
    codes.push(await code());
    const current = codes[codes.length - 1];
    keep(await api.verify(token, wrong(current)));
    // Errors the global filter logs: a bad body and a refused token.
    keep(await api.verify(token, ''));
    keep(await api.probe(token));
    const verified = keep(await api.verify(token, current));
    keep(await api.reset(verified.body.data.token));

    // A send that fails logs too.
    resend.mockImplementation(async (_url, init) => {
      mails.push(JSON.parse(init.body as string).text);
      return new Response('{"message":"mail refused"}', { status: 422 });
    });
    row.resetCodeLastSentAt = null;
    expect(keep(await api.forgot()).status).toBe(200);
    codes.push(await code());

    const text = JSON.stringify(responses);
    const logs = logged
      .map((args) =>
        args
          .map((a) => (a instanceof Error ? a.stack : JSON.stringify(a)))
          .join(' '),
      )
      .join('\n');
    expect(logs).toContain('mail refused');
    for (const secret of codes) {
      expect(text).not.toContain(secret);
      expect(logs).not.toContain(secret);
    }
    for (const secret of [...tokens, PASSWORD, NEW_PASSWORD]) {
      expect(logs).not.toContain(secret);
    }
    for (const field of [...SERVER_ONLY, 'verificationCode', 'password"']) {
      expect(text).not.toContain(`"${field.replace('"', '')}"`);
    }
  });

  it('leaves the new fields out of a data download', () => {
    const stored = Object.fromEntries(SERVER_ONLY.map((f) => [f, 'x']));
    expect(withoutPrivateFields({ id: 'u1', ...stored })).toEqual({ id: 'u1' });
  });
});
