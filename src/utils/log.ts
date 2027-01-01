import { HttpException } from '@nestjs/common';
import { dirname, relative, resolve, sep } from 'node:path';

/// `src`, or `dist` once built.
const OWN_CODE = resolve(__dirname, '..');
const FRAME = /^\s+at (?:(.+) \()?(.+?):(\d+):\d+\)?$/;

/// What may be logged about a failure. Never the error object itself: it can
/// carry the request (an axios error does) or the record being saved.
export function errorSummary(error: any): string {
  // Another service's reply: the status is enough.
  if (error?.isAxiosError && error.response?.status) {
    return `HTTP ${error.response.status}`;
  }
  if (error?.http_code) return `HTTP ${error.http_code}`;
  const said = describe(error);
  // Thrown on purpose: its message says enough.
  if (error instanceof HttpException) return said;
  const from = ownFrames(error);
  return from ? `${said} at ${from}` : said;
}

function describe(error: any): string {
  // No response came, and the message can quote the address called.
  if (error?.isAxiosError) return error.code || 'request failed';
  // Database errors quote the values: only the kind of failure.
  if (error?.name?.startsWith('Mongo') && !error.name.startsWith('Mongoose')) {
    return [error.name, error.code, error.codeName].filter(Boolean).join(' ');
  }
  if (error?.name === 'CastError') return `CastError at ${error.path}`;
  if (error?.name === 'ValidationError' && error.errors) {
    return `ValidationError at ${Object.keys(error.errors).join(', ')}`;
  }
  // Text we wrote ourselves.
  if (typeof error === 'string') return redact(error);
  if (error instanceof HttpException) return redact(error.message);
  // Anything unexpected: its message could hold what was being saved, and an
  // amount or a name can't be picked out of it.
  return (
    [error?.name, error?.code].filter(Boolean).join(' ') || 'unknown error'
  );
}

/// Where it was thrown: up to 3 frames of our own code.
function ownFrames(error: any): string {
  let stack: string = typeof error?.stack === 'string' ? error.stack : '';
  // The stack opens with the message, which can run over several lines and
  // even look like a frame.
  const message = String(error?.message ?? '');
  const start = message ? stack.indexOf(message) : -1;
  if (start >= 0) stack = stack.slice(start + message.length);

  return stack
    .split('\n')
    .map((line) => FRAME.exec(line))
    .filter((frame) => frame?.[2].startsWith(OWN_CODE + sep))
    .slice(0, 3)
    .map(([, name, file, line]) => {
      const where = `${relative(dirname(OWN_CODE), file)}:${line}`;
      return name ? `${name} (${where})` : where;
    })
    .join(', ');
}

function redact(message: string): string {
  // A parser quotes the text it couldn't read.
  if (/is not valid JSON|JSON (at position|input)/.test(message)) {
    return 'invalid JSON';
  }
  return (
    message
      // Nest's "Cannot GET /path?query".
      .replace(/\?\S+/g, '')
      .replace(/[^\s<>"'(){}]+@[^\s<>"'(){}]+/g, '[address]')
      // Phone numbers.
      .replace(/\+?\b\d{7,15}\b/g, '[number]')
  );
}
