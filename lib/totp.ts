import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Two-factor sign-in with an authenticator app (Google Authenticator, Microsoft Authenticator,
 * 1Password, Authy): the time-based one-time codes of RFC 6238, SHA-1, 6 digits, 30 seconds.
 * Node runtime only (node:crypto); never import this from middleware.ts.
 *
 * The shared secret is stored encrypted with a key derived from AUTH_SECRET, so a copy of the
 * database alone cannot produce codes. Recovery codes are stored only as hashes.
 */

const STEP = 30;
const DIGITS = 6;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('not base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** A new random secret, base32, 160 bits as RFC 4226 recommends. */
export const newSecret = () => base32Encode(randomBytes(20));

/** The code for one 30-second step. */
export function codeAt(secret: string, step: number, digits = DIGITS): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const off = mac[mac.length - 1] & 15;
  const n = ((mac[off] & 0x7f) << 24) | (mac[off + 1] << 16) | (mac[off + 2] << 8) | mac[off + 3];
  return String(n % 10 ** digits).padStart(digits, '0');
}

export const stepOf = (ms: number) => Math.floor(ms / 1000 / STEP);

/**
 * The step a typed code belongs to, or null. One step either side is accepted for a phone
 * clock a little off; a step at or before `lastUsed` is refused, so a code cannot be used twice.
 */
export function matchCode(secret: string, code: string, now = Date.now(), lastUsed = -1): number | null {
  const typed = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(typed)) return null;
  const t = stepOf(now);
  for (const step of [t, t - 1, t + 1]) {
    if (step <= lastUsed) continue;
    const want = codeAt(secret, step);
    if (timingSafeEqual(Buffer.from(want), Buffer.from(typed))) return step;
  }
  return null;
}

/** What the authenticator app scans. */
export const otpauthUri = (issuer: string, account: string, secret: string) =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP}`;

function key(): Buffer {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error('AUTH_SECRET environment variable is not set');
  return createHash('sha256').update(`${s}:totp`).digest();
}

/** AES-256-GCM, stored as iv.tag.ciphertext in base64. */
export function sealSecret(secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}

/** The secret, or null when the value was altered or sealed under another AUTH_SECRET. */
export function openSecret(sealed: string | null | undefined): string | null {
  try {
    const [iv, tag, enc] = String(sealed ?? '').split('.').map((p) => Buffer.from(p, 'base64'));
    if (!iv?.length || !tag?.length || !enc?.length) return null;
    const d = createDecipheriv('aes-256-gcm', key(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
  } catch { return null; }
}

/** Ten single-use recovery codes, shown once; only their hashes are kept. */
export function newRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: 10 }, () => {
    const h = randomBytes(5).toString('hex');
    return `${h.slice(0, 5)}-${h.slice(5)}`;
  });
  return { codes, hashes: codes.map(hashRecovery) };
}

export const hashRecovery = (code: string) =>
  createHash('sha256').update(String(code).toLowerCase().replace(/[^0-9a-f]/g, '')).digest('hex');
