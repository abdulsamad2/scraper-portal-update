import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Password hashing with scrypt from Node itself: memory-hard, salted per
 * password, no dependency to keep patched. Node runtime only — never import
 * this from middleware.ts (Edge has no node:crypto).
 *
 * Stored as scrypt$N$r$p$salt$hash so the cost can be raised later without
 * breaking the passwords already saved.
 */
const N = 2 ** 15, R = 8, P = 1, KEYLEN = 64;

const derive = (password: string, salt: Buffer, n: number, r: number, p: number, len: number) =>
  new Promise<Buffer>((ok, fail) => scrypt(password.normalize('NFKC'), salt, len, { N: n, r, p, maxmem: 256 * n * r }, (e, key) => (e ? fail(e) : ok(key))));

/**
 * Each check holds about 32 MB, so a flood of sign-ins could run the server out of memory.
 * At most 4 run at once and 32 wait; beyond that the caller gets PasswordBusy straight away.
 */
export class PasswordBusy extends Error { constructor() { super('Too many sign-ins at once'); } }
const MAX_ACTIVE = 4, MAX_WAITING = 32;
let active = 0;
const waiting: (() => void)[] = [];
async function inSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (active < MAX_ACTIVE) active++;
  else if (waiting.length >= MAX_WAITING) throw new PasswordBusy();
  else await new Promise<void>((go) => waiting.push(go)); // the finishing check hands its slot over
  try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else active--; }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await inSlot(() => derive(password, salt, N, R, P, KEYLEN));
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

/** Constant-time check. A malformed stored value never matches. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (typeof password !== 'string') return false;
  const [alg, n, r, p, salt, hash] = (stored ?? '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = await inSlot(() => derive(password, Buffer.from(salt, 'base64'), Number(n), Number(r), Number(p), want.length).catch(() => null));
  return !!got && got.length === want.length && timingSafeEqual(got, want);
}

export const MIN_PASSWORD = 10;
/** Why a new password is not acceptable, or null. Length is what matters; no forced symbols. */
export function passwordProblem(password: unknown, username = ''): string | null {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
  if (password.length > 200) return 'Password is too long.';
  if (username && password.toLowerCase().includes(username.toLowerCase())) return 'Password must not contain the username.';
  if (/^(.)\1+$/.test(password)) return 'Password must not be one repeated character.';
  return null;
}

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

/**
 * How many times this password appears in known data breaches, from Have I Been Pwned's
 * Pwned Passwords list. Only the first 5 characters of its SHA-1 hash leave the server
 * (k-anonymity), and padding hides which reply was useful. null when the service could not
 * be reached: the caller lets the password through rather than blocking an admin.
 */
export async function timesLeaked(password: string, fetcher: typeof fetch = fetch): Promise<number | null> {
  const hash = createHash('sha1').update(password).digest('hex').toUpperCase();
  try {
    const r = await fetcher(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    for (const line of (await r.text()).split('\n')) {
      const [suffix, count] = line.trim().split(':');
      if (suffix === hash.slice(5)) return Number(count) || 0;
    }
    return 0;
  } catch { return null; }
}

/** passwordProblem, plus refusing passwords already in breach lists: those are the first ones attackers try. */
export async function newPasswordProblem(password: unknown, username = ''): Promise<string | null> {
  const problem = passwordProblem(password, username);
  if (problem) return problem;
  const leaked = await timesLeaked(password as string);
  return leaked ? `This password has appeared in data breaches ${leaked.toLocaleString('en-US')} times, so attackers try it first. Choose another.` : null;
}
