import { INestApplication } from '@nestjs/common';

/// Set on every response from an app under test.
const OURS = 'x-test-api';

/// Listens once on 127.0.0.1, for supertest to reuse. Left to itself it opens
/// a port per request on every address, and another program holding that port
/// on 127.0.0.1 then gets the request.
export async function listen(app: INestApplication) {
  await app.init();
  // On the server itself, so even a refusal by the first middleware has it.
  app
    .getHttpServer()
    .prependListener('request', (_req, res) => res.setHeader(OURS, '1'));
  await app.listen(0, '127.0.0.1');
}

/// [res], if its status is the one wanted; else a failure that shows it.
export function expectStatus<T extends Answer>(
  res: T,
  wanted: number | ((status: number) => boolean),
): T {
  const fine =
    typeof wanted === 'number' ? res.status === wanted : wanted(res.status);
  if (fine) return res;
  throw new Error(
    [
      `Expected status ${wanted}, got ${res.status}`,
      res.headers[OURS]
        ? 'The response came from our API.'
        : 'The response did NOT come from our API.',
      `headers: ${shown(res.headers)}`,
      `body: ${shown(Object.keys(res.body ?? {}).length ? res.body : res.text)}`,
    ].join('\n'),
  );
}

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body?: unknown;
  text?: string;
}

const SECRET_NAME = /token|password|secret|hash|cookie|authorization|key|otp/i;

/// As JSON, with tokens and codes hidden.
function shown(value: unknown): string {
  const json = JSON.stringify(value ?? '', (name, v) => {
    // A header such as set-cookie is a list.
    const plain = typeof v !== 'object' || Array.isArray(v);
    if (v && plain && SECRET_NAME.test(name)) return '[hidden]';
    // Our `code` is the status as a number; a sign-in code is a string.
    if (/code$/i.test(name) && typeof v === 'string') return '[hidden]';
    return v;
  });
  return (
    json
      // Session tokens, long ids and keys, then sign-in codes.
      .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[hidden]')
      .replace(/[A-Za-z0-9_]{32,}/g, '[hidden]')
      .replace(/\d{6,}/g, '[hidden]')
      .slice(0, 2000)
  );
}
