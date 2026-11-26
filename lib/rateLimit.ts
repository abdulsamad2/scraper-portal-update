/**
 * Small in-memory rate limiter for sign-in.
 * shortcut: per server process, so limits reset on restart and are not shared between
 * several app instances; move to MongoDB or Redis if the portal ever runs more than one.
 */
const buckets = new Map<string, { n: number; reset: number }>();
const MAX_KEYS = 20_000;

/** Counts one attempt for `key` and says whether it is over `limit` within `windowMs`. */
export function overLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  if (buckets.size >= MAX_KEYS && !buckets.has(key)) {
    for (const [k, b] of buckets) if (now > b.reset) buckets.delete(k);
    // Still full: a flood of made-up keys shares one bucket, so it cannot push real entries out
    if (buckets.size >= MAX_KEYS) key = `overflow:${key.split(':')[0]}`;
  }
  const b = buckets.get(key);
  if (!b || now > b.reset) { buckets.set(key, { n: 1, reset: now + windowMs }); return false; }
  b.n++;
  return b.n > limit;
}

export const clearLimit = (key: string) => { buckets.delete(key); };

/**
 * The caller's address. Set TRUSTED_IP_HEADER (for example `x-real-ip` or `cf-connecting-ip`)
 * to the header your proxy sets. Otherwise the right-most x-forwarded-for entry is used: the one
 * the nearest proxy added, where the left-most is whatever the client chose to send.
 */
export function clientIp(request: Request): string {
  const trusted = process.env.TRUSTED_IP_HEADER;
  const v = trusted ? request.headers.get(trusted) : request.headers.get('x-forwarded-for')?.split(',').pop();
  return v?.trim() || 'unknown';
}
