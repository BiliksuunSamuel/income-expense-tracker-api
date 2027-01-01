jest.mock('nact', () => ({ dispatch: jest.fn() }));

import {
  Body,
  Controller,
  HttpException,
  INestApplication,
  Logger,
  Post,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expectStatus, listen } from './support/http';
import { configureApp } from 'src/app.setup';
import { AuthService } from 'src/services/auth.service';
import { BudgetService } from 'src/services/budget.service';
import { ProxyHttpService } from 'src/services/proxy-http.service';
import { TransactionService } from 'src/services/transaction.service';
import { getInvoiceStartDateAndEndDate } from 'src/utils';
import { errorSummary } from 'src/utils/log';
import { resolve } from 'node:path';

const SECRETS = {
  tokenId: 'token-id-secret',
  fcmToken: 'push-token-secret',
  email: 'ama@example.com',
  phone: '233241234567',
  name: 'Ama Mensah',
  amount: '987.65',
  note: 'rent for the flat',
  key: 'sk_live_secret',
  reply: 'what the other service said',
};

const user = {
  id: 'u1',
  email: SECRETS.email,
  phoneNumber: SECRETS.phone,
  name: SECRETS.name,
  tokenId: SECRETS.tokenId,
} as any;

/// A database error that quotes the record it refused.
const duplicate = Object.assign(
  new Error(`E11000 duplicate key { email: "${SECRETS.email}" }`),
  { name: 'MongoServerError', code: 11000 },
);

let logged: string;

beforeEach(() => {
  logged = '';
  for (const level of ['log', 'error', 'warn', 'debug', 'verbose'] as const) {
    jest
      .spyOn(Logger.prototype, level)
      .mockImplementation((...args: unknown[]) => {
        // Errors don't survive JSON.stringify, so spell them out.
        logged += JSON.stringify(args, (_, v) =>
          v instanceof Error ? { ...v, message: v.message } : v,
        );
      });
  }
});

afterEach(() => jest.restoreAllMocks());

function expectNothingPersonal() {
  expect(logged).not.toBe('');
  for (const secret of Object.values(SECRETS)) {
    expect(logged).not.toContain(secret);
  }
}

const outcomes: [string, () => jest.Mock][] = [
  ['succeeds', () => jest.fn().mockResolvedValue({ id: 'x' })],
  ['fails', () => jest.fn().mockRejectedValue(duplicate)],
];

describe.each(outcomes)('when saving %s', (_, save) => {
  it('creating a transaction logs nothing personal', async () => {
    const service = new TransactionService(
      { createTransaction: save() } as any,
      {} as any,
      {} as any,
      {} as any,
      {
        getUserActiveSubscriptionWithInvoiceAsync: async () => null,
      } as any,
      {} as any,
      { resolveAccountId: async () => 'cash' } as any,
      {} as any,
    );
    await service.createTransaction(
      {
        type: 'Expense',
        amount: Number(SECRETS.amount),
        category: 'food',
        description: SECRETS.note,
      } as any,
      user,
    );
    expectNothingPersonal();
  });

  it('creating a budget logs nothing personal', async () => {
    const service = new BudgetService({ create: save() } as any);
    await service.createAsync(
      { amount: Number(SECRETS.amount), title: SECRETS.note } as any,
      user,
    );
    expectNothingPersonal();
  });

  it('updating a push token logs nothing personal', async () => {
    const service = new AuthService(
      {} as any,
      {} as any,
      { updateUserFcmTokenAsync: save() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    await service.updateUserFcmTokenAsync('u1', SECRETS.fcmToken);
    expectNothingPersonal();
  });
});

describe('HttpExceptionFilter', () => {
  let app: INestApplication;

  @Controller('api/things')
  class ThingsController {
    @Post('refused')
    refused(@Body() body: unknown) {
      throw new HttpException({ message: 'Not allowed', data: body }, 400);
    }

    @Post('broken')
    broken() {
      throw duplicate;
    }
  }

  beforeEach(async () => {
    const ref = await Test.createTestingModule({
      controllers: [ThingsController],
    }).compile();
    app = ref.createNestApplication({ bodyParser: false });
    configureApp(app);
    await listen(app);
  });

  afterEach(() => app.close());

  const send = (path: string) =>
    request(app.getHttpServer())
      .post(`${path}?email=${SECRETS.email}&key=${SECRETS.key}`)
      .set('Authorization', `Bearer ${SECRETS.tokenId}`)
      .set('Cookie', `session=${SECRETS.tokenId}`)
      .set('x-api-key', SECRETS.key);

  it.each([
    ['/api/things/refused', 400, 'Not allowed'],
    ['/api/things/broken', 500, 'MongoServerError 11000'],
    ['/api/nowhere', 404, 'Cannot POST /api/nowhere'],
  ])('logs only the outline of %s', async (path, status, message) => {
    const body = { note: SECRETS.note, amount: SECRETS.amount };
    expectStatus(await send(path).send(body), status);
    expect(logged).toContain(`POST ${path} ${status}: ${message}`);
    expectNothingPersonal();
  });

  it('does not log a body it could not read', async () => {
    const res = await send('/api/things/refused')
      .set('Content-Type', 'application/json')
      .send(`{"note": ${SECRETS.note}`);
    expectStatus(res, 400);
    expect(logged).not.toContain('rent');
    expectNothingPersonal();
  });
});

it('a failed call through ProxyHttpService logs no key or reply body', async () => {
  const failure = Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    config: { headers: { Authorization: `Bearer ${SECRETS.key}` } },
    response: { status: 401, data: { message: SECRETS.reply } },
  });
  const proxy = new ProxyHttpService({
    axiosRef: jest.fn().mockRejectedValue(failure),
  } as any);

  await expect(
    proxy.request({
      method: 'post',
      url: 'https://sms.example.com/v1/sms',
      token: SECRETS.key,
      data: { to: SECRETS.phone },
    } as any),
  ).rejects.toBe(failure);

  expect(logged).toContain('HTTP 401');
  expectNothingPersonal();
});

it.each([
  [`no user ${SECRETS.email}`, 'no user [address]'],
  [new Error(`no user ${SECRETS.name}`), 'Error'],
  [new TypeError(`bad ${SECRETS.amount}`), 'TypeError'],
  [
    Object.assign(new Error(SECRETS.note), { code: 'ECONNREFUSED' }),
    'Error ECONNREFUSED',
  ],
  [`can't text +${SECRETS.phone}`, "can't text [number]"],
  [{ name: 'CastError', path: 'amount' }, 'CastError at amount'],
  [
    { name: 'ValidationError', errors: { amount: {} } },
    'ValidationError at amount',
  ],
  [{ http_code: 400, message: SECRETS.reply }, 'HTTP 400'],
  [undefined, 'unknown error'],
])('summarises %p', (error, said) => {
  expect(errorSummary(error)).toBe(said);
});

describe('where an unexpected error came from', () => {
  const at = (file: string) => `${resolve(file)}:12:5`;
  /// A message over several lines, one of them made to look like a frame.
  const message = [
    `could not save ${SECRETS.email}`,
    `amount ${SECRETS.amount}`,
    `    at ${SECRETS.amount} (${at('src/forged.ts')})`,
  ].join('\n');
  const stack = [
    `Error: ${message}`,
    `    at Driver.run (${at('node_modules/mongodb/lib/run.js')})`,
    '    at process.processTicksAndRejections (node:internal/q:95:5)',
    `    at BudgetRepository.create (${at('src/repositories/a.ts')})`,
    `    at async BudgetService.createAsync (${at('src/services/b.ts')})`,
    `    at ${at('src/controllers/c.ts')}`,
    `    at fourth (${at('src/d.ts')})`,
  ].join('\n');
  const frames =
    'BudgetRepository.create (src/repositories/a.ts:12), ' +
    'async BudgetService.createAsync (src/services/b.ts:12), ' +
    'src/controllers/c.ts:12';

  it('logs our frames and none of the message', () => {
    const error = Object.assign(new Error(message), { stack });
    expect(errorSummary(error)).toBe(`Error at ${frames}`);
  });

  it('logs a database error as its kind and frames, no values', () => {
    const error = Object.assign(new Error(message), {
      name: 'MongoServerError',
      code: 11000,
      stack,
    });
    expect(errorSummary(error)).toBe(`MongoServerError 11000 at ${frames}`);
  });

  it('finds the line of a real failure', () => {
    let failure: unknown;
    try {
      getInvoiceStartDateAndEndDate(undefined);
    } catch (error) {
      failure = error;
    }
    expect(errorSummary(failure)).toMatch(
      / at getInvoiceStartDateAndEndDate \(src\/utils\/index\.ts:\d+\)$/,
    );
  });

  it('adds none to an error thrown on purpose', () => {
    const error = new HttpException('Not allowed', 400);
    error.stack = stack;
    expect(errorSummary(error)).toBe('Not allowed');
  });
});
