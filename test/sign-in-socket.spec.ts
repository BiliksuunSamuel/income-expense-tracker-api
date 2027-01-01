import { INestApplication, Logger } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { io, Socket } from 'socket.io-client';
import { configureApp } from 'src/app.setup';
import { UserRepository } from 'src/repositories/user.repository';
import { EventGatewayService } from 'src/services/events.gateway.service';

const SECRET = 'test-secret';
const savedKey = process.env.EdgeKey;

let app: INestApplication;
let url: string;
let logged: string[];
let clients: Socket[];
let users: Record<string, any>;
let databaseDown: boolean;
let tokens: string[];

const jwt = new JwtService({
  secret: SECRET,
  signOptions: { expiresIn: '1h' },
});

beforeEach(() => {
  delete process.env.EdgeKey;
  logged = [];
  clients = [];
  tokens = [];
  databaseDown = false;
  users = {
    u1: { id: 'u1', tokenId: 'token-id-one', authenticated: true },
    u2: { id: 'u2', tokenId: 'token-id-two' },
  };
  for (const level of ['log', 'error', 'warn', 'debug', 'verbose'] as const) {
    jest
      .spyOn(Logger.prototype, level)
      .mockImplementation(
        (...args: unknown[]) => void logged.push(JSON.stringify(args)),
      );
  }
});

afterEach(async () => {
  clients.forEach((client) => client.close());
  await app?.close();
  app = undefined;
  jest.restoreAllMocks();
  if (savedKey === undefined) delete process.env.EdgeKey;
  else process.env.EdgeKey = savedKey;
});

async function start() {
  const ref = await Test.createTestingModule({
    imports: [JwtModule.register({ global: true, secret: SECRET })],
    providers: [
      EventGatewayService,
      {
        provide: UserRepository,
        useValue: {
          getByIdAsync: async (id: string) => {
            if (databaseDown) throw new Error('database down');
            return users[id] ? { ...users[id] } : null;
          },
        },
      },
    ],
  }).compile();
  app = ref.createNestApplication();
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  url = `http://127.0.0.1:${app.getHttpServer().address().port}`;
}

function sign(claims: Record<string, unknown>) {
  const token = jwt.sign(claims);
  tokens.push(token);
  return token;
}

const session = (id = 'u1') => sign({ id, tokenId: users[id].tokenId });

/// A new sign-in: the stored `tokenId` changes and the old token stops working.
function signInAgain(id = 'u1') {
  users[id].tokenId += '-new';
  return session(id);
}

/// Resolves with the client once connected, or rejects with the refusal.
function connect(token?: string, headers?: Record<string, string>) {
  const client = io(url, {
    transports: ['websocket'],
    reconnection: false,
    extraHeaders: headers,
    ...(token !== undefined && { auth: { token } }),
  });
  clients.push(client);
  const heard: unknown[] = [];
  client.on('signIn', (data) => heard.push(data));
  return new Promise<{ client: Socket; heard: unknown[] }>(
    (resolve, reject) => {
      client.on('connect', () => resolve({ client, heard }));
      client.on('connect_error', reject);
    },
  );
}

/// Waits for an expected message, however slow the machine.
async function heardSomething(heard: unknown[]) {
  while (!heard.length) await new Promise((done) => setTimeout(done, 5));
}

/// Long enough for a message that shouldn't come to have come.
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

describe('connecting', () => {
  it.each<[string, () => string | undefined]>([
    ['no token', () => undefined],
    ['an empty token', () => ''],
    ['a bad token', () => 'not-a-token'],
    [
      'a pending token',
      () => sign({ id: 'u1', tokenId: users.u1.tokenId, pending: 'login' }),
    ],
    [
      'a replaced token',
      () => {
        const old = session();
        signInAgain();
        return old;
      },
    ],
    [
      'a suspended user',
      () => {
        users.u1.status = 'Inactive';
        return session();
      },
    ],
    [
      'a user who never entered a code',
      () => {
        users.u1.authenticated = false;
        return session();
      },
    ],
    ['a deleted user', () => sign({ id: 'gone', tokenId: 'x' })],
  ])('refuses %s', async (_name, token) => {
    await start();
    await expect(connect(token())).rejects.toThrow(/^Unauthorized$/);
  });

  it('refuses when the database fails', async () => {
    await start();
    databaseDown = true;
    await expect(connect(session())).rejects.toThrow(/^Service unavailable$/);
  });

  it('still asks for the edge key', async () => {
    process.env.EdgeKey = 'edge-test-key';
    await start();
    await expect(connect(session())).rejects.toThrow();
    const ok = await connect(session(), { 'X-Edge-Key': 'edge-test-key' });
    expect(ok.client.connected).toBe(true);
  });
});

describe('signIn', () => {
  it("reaches the user's other device, and no one else", async () => {
    await start();
    const first = await connect(session());
    const other = await connect(session('u2'));
    const second = await connect(signInAgain());

    second.client.emit('signIn', { userId: 'u1', tokenId: 'whatever' });
    await heardSomething(first.heard);
    await settle();

    expect(first.heard).toEqual([{ userId: 'u1', tokenId: users.u1.tokenId }]);
    expect(second.heard).toEqual([]);
    expect(other.heard).toEqual([]);
  });

  it('ignores a forged userId', async () => {
    await start();
    const victim = await connect(session('u2'));
    const mine = await connect(session());
    const attacker = await connect(session());

    attacker.client.emit('signIn', { userId: 'u2', tokenId: 'forged' });
    await heardSomething(mine.heard);
    await settle();

    expect(victim.heard).toEqual([]);
    expect(mine.heard).toEqual([{ userId: 'u1', tokenId: users.u1.tokenId }]);
  });

  it('is not passed on from a replaced connection', async () => {
    await start();
    const stale = await connect(session());
    const current = await connect(signInAgain());

    const dropped = new Promise((done) => stale.client.on('disconnect', done));
    stale.client.emit('signIn');
    await dropped;
    await settle();

    expect(current.heard).toEqual([]);
    expect(stale.client.connected).toBe(false);
  });

  it('is dropped when the database fails', async () => {
    await start();
    const first = await connect(session());
    const second = await connect(session());
    databaseDown = true;

    second.client.emit('signIn');
    await settle();

    expect(first.heard).toEqual([]);
    expect(second.client.connected).toBe(true);
  });
});

it('logs no token, tokenId or payload', async () => {
  await start();
  const old = session();
  await connect(old);
  const second = await connect(signInAgain());
  second.client.emit('signIn', { note: 'payload-marker' });
  await settle();
  await expect(connect(old)).rejects.toThrow();
  databaseDown = true;
  second.client.emit('signIn', { note: 'payload-marker' });
  await expect(connect(session())).rejects.toThrow();

  const all = logged.join('\n');
  expect(all).toContain('could not check a socket');
  for (const secret of [...tokens, 'token-id-one', 'payload-marker']) {
    expect(all).not.toContain(secret);
  }
});
