// Before anything reads the configuration: no real secret.
process.env.PaystackSecretKey = 'sk_test_example';

import {
  INestApplication,
  Logger,
  MiddlewareConsumer,
  Module,
} from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { createHmac } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import request from 'supertest';
import { expectStatus, listen } from './support/http';
import { configureApp } from 'src/app.setup';
import { PaystackWebhookController } from 'src/controllers/paystack-webhook.controller';
import { UserRepository } from 'src/repositories/user.repository';
import { AuthService } from 'src/services/auth.service';
import { BillingCycleService } from 'src/services/billing-cycle.service';
import { EventGatewayService } from 'src/services/events.gateway.service';
import { InvoiceService } from 'src/services/invoice.service';
import { AppModule } from 'src/modules/app.module';

const CONSOLE = 'https://iet-console.plinthconsult.com';
const SITE = 'https://iet.plinthconsult.com';
const KEY = 'edge-test-key';
const WEBHOOK = '/api/payments/paystack/webhook';
const ENV = ['NODE_ENV', 'WebOrigins', 'EdgeKey'] as const;
const saved = ENV.map((name) => process.env[name]);

let app: INestApplication;
let logged: string[];
let confirm: jest.Mock;

beforeEach(() => {
  delete process.env.WebOrigins;
  delete process.env.EdgeKey;
  logged = [];
  for (const level of ['log', 'error', 'warn', 'debug', 'verbose'] as const) {
    jest
      .spyOn(Logger.prototype, level)
      .mockImplementation(
        (...args: unknown[]) => void logged.push(JSON.stringify(args)),
      );
  }
});

afterEach(async () => {
  await app?.close();
  app = undefined;
  jest.restoreAllMocks();
  ENV.forEach((name, i) => {
    if (saved[i] === undefined) delete process.env[name];
    else process.env[name] = saved[i];
  });
});

async function start(env: Partial<Record<(typeof ENV)[number], string>> = {}) {
  Object.assign(process.env, env);
  confirm = jest.fn();

  @Module({
    imports: [JwtModule.register({ global: true, secret: 'test-secret' })],
    controllers: [PaystackWebhookController],
    providers: [
      EventGatewayService,
      { provide: InvoiceService, useValue: { confirmReference: confirm } },
      { provide: UserRepository, useValue: {} },
      {
        provide: AuthService,
        useValue: { getAuthDetails: async () => null },
      },
      { provide: BillingCycleService, useValue: {} },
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
  configureApp(app);
  await listen(app);
  return request(app.getHttpServer());
}

const allowOrigin = 'access-control-allow-origin';
const preflight = (http: Awaited<ReturnType<typeof start>>, origin: string) =>
  http
    .options('/api/transactions')
    .set('Origin', origin)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'authorization,content-type');

function webhook(http: Awaited<ReturnType<typeof start>>) {
  // Spacing that re-serialising would lose: the signature is over these bytes.
  const raw = '{ "event": "charge.success",  "data": { "reference": "r1" } }';
  const signature = createHmac('sha512', 'sk_test_example')
    .update(raw)
    .digest('hex');
  return http
    .post(WEBHOOK)
    .set('Content-Type', 'application/json')
    .set('x-paystack-signature', signature)
    .send(raw);
}

describe('CORS', () => {
  it.each(['production', 'development'])(
    'lets each known site in, in %s',
    async (env) => {
      const http = await start({ NODE_ENV: env });
      for (const origin of [CONSOLE, SITE]) {
        const pre = await preflight(http, origin);
        expectStatus(pre, 204);
        expect(pre.headers[allowOrigin]).toBe(origin);
        expect(pre.headers['access-control-allow-headers']).toContain(
          'authorization',
        );
        const res = await http.get('/').set('Origin', origin);
        expect(res.headers[allowOrigin]).toBe(origin);
      }
    },
  );

  it.each([
    'https://example.com',
    'http://iet.plinthconsult.com',
    'https://iet.plinthconsult.com.evil.com',
    'http://localhost:3000',
    'http://127.0.0.1:5173',
    'null',
  ])('gives %s no CORS headers in production', async (origin) => {
    const http = await start({ NODE_ENV: 'production' });
    for (const res of [
      await preflight(http, origin),
      await http.get('/').set('Origin', origin),
    ]) {
      expectStatus(res, (status) => status < 500);
      const cors = Object.keys(res.headers).filter((h) =>
        h.startsWith('access-control-'),
      );
      expect(cors).toEqual([]);
    }
  });

  it('allows localhost on any port outside production only', async () => {
    const http = await start({ NODE_ENV: 'development' });
    for (const origin of [
      'http://localhost',
      'http://localhost:3000',
      'http://127.0.0.1:5173',
    ]) {
      expect((await preflight(http, origin)).headers[allowOrigin]).toBe(origin);
    }
    const evil = await preflight(http, 'http://localhost.evil.com');
    expect(evil.headers[allowOrigin]).toBeUndefined();
  });

  it('takes the list from WebOrigins, trimmed', async () => {
    const http = await start({
      WebOrigins: ' https://a.example.com , https://b.example.com ',
    });
    const b = await preflight(http, 'https://b.example.com');
    expect(b.headers[allowOrigin]).toBe('https://b.example.com');
    expect((await preflight(http, SITE)).headers[allowOrigin]).toBeUndefined();
  });

  it('lets a request with no Origin through', async () => {
    const http = await start({ NODE_ENV: 'production' });
    expectStatus(await webhook(http), 200);
  });
});

describe('API docs', () => {
  it('are not there in production', async () => {
    const http = await start({ NODE_ENV: 'production' });
    const root = await http.get('/');
    expectStatus(root, 200);
    expect(root.body).toEqual({ status: 'ok' });
    for (const path of ['/-json', '/-yaml', '/swagger-ui-init.js']) {
      const res = await http.get(path);
      expectStatus(res, (status) => status !== 200);
      expect(res.text).not.toMatch(/openapi|swagger/i);
    }
  });

  it('are there outside production', async () => {
    const http = await start({ NODE_ENV: 'development' });
    expect(expectStatus(await http.get('/'), 200).text).toContain('swagger');
    expect(
      expectStatus(await http.get('/-json'), 200).body.openapi,
    ).toBeDefined();
  });
});

describe('edge key', () => {
  it('refuses a missing or wrong key, before reading the body', async () => {
    const http = await start({ NODE_ENV: 'production', EdgeKey: KEY });
    for (const key of [undefined, 'wrong', `${KEY}x`]) {
      // Not JSON: had it been read, this would be a 400.
      const req = http.post(WEBHOOK).set('Content-Type', 'application/json');
      if (key) req.set('X-Edge-Key', key);
      const res = await req.send('{ not json');
      expectStatus(res, 403);
      expect(res.body).toEqual({ message: 'Forbidden' });

      const pre = await preflight(http, SITE);
      expectStatus(pre, 403);
    }
    expectStatus(await http.get('/api/invoices/update-status'), 403);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('lets the right key through, and GET / without one', async () => {
    const http = await start({ NODE_ENV: 'production', EdgeKey: KEY });
    expectStatus(await webhook(http).set('X-Edge-Key', KEY), 200);
    expect(confirm).toHaveBeenCalledWith('r1');
    expect(expectStatus(await http.get('/'), 200).body).toEqual({
      status: 'ok',
    });
  });

  it('checks nothing when unset, and says so once in production', async () => {
    const http = await start({ NODE_ENV: 'production' });
    expectStatus(await webhook(http), 200);
    expect(confirm).toHaveBeenCalledWith('r1');
    expect(logged.filter((l) => l.includes('EdgeKey'))).toHaveLength(1);
  });

  it('is not logged', async () => {
    const http = await start({ NODE_ENV: 'production', EdgeKey: KEY });
    // An error the global filter logs (no middleware here).
    const res = await http.get('/api/admin/nowhere').set('X-Edge-Key', KEY);
    expectStatus(res, (status) => status >= 400);
    await http.get('/api/admin/nowhere').set('X-Edge-Key', 'a-wrong-guess');
    expect(logged.join('\n')).toContain('GET /api/admin/nowhere 404');
    expect(logged.join('\n')).not.toContain(KEY);
  });

  it('is asked of Socket.IO too', async () => {
    await start({ EdgeKey: KEY });
    const { port } = app.getHttpServer().address();
    const status = (path: string, headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        const req = httpRequest(
          { host: '127.0.0.1', port, path, headers },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        );
        req.on('upgrade', (res, socket) => {
          socket.destroy();
          resolve(res.statusCode);
        });
        req.on('error', reject);
        req.end();
      });
    const polling = '/socket.io/?EIO=4&transport=polling';
    const socket = '/socket.io/?EIO=4&transport=websocket';
    const upgrade = {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
    };

    expect(await status(polling, {})).toBe(403);
    expect(await status(socket, upgrade)).toBeGreaterThanOrEqual(400);
    expect(await status('/socket.io/socket.io.js', {})).not.toBe(200);
    expect(await status(polling, { 'X-Edge-Key': KEY })).toBe(200);
    expect(await status(socket, { ...upgrade, 'X-Edge-Key': KEY })).toBe(101);
  });
});
