import { createHash, timingSafeEqual } from 'node:crypto';
import { IncomingMessage } from 'node:http';

export const EDGE_KEY_HEADER = 'x-edge-key';

/// Whether [req] carries the key Cloudflare adds. Compared as digests, so the
/// time taken says nothing about the key or its length.
export function hasEdgeKey(req: IncomingMessage, key: string): boolean {
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const given = req.headers[EDGE_KEY_HEADER];
  return (
    typeof given === 'string' && timingSafeEqual(digest(given), digest(key))
  );
}
