import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import dbConnect from '@/lib/dbConnect';
import { User, LoginEvent } from '@/models/userModel';
import { cookies } from 'next/headers';
import { clientIp } from '@/lib/rateLimit';
import { getSession, createSessionToken, getSessionCookieConfig, getExpiredCookieConfig, verifySessionToken, COOKIE_NAME } from '@/lib/auth';
import { cleanAccess, cleanDenied, type Role, type Session } from '@/lib/access';
import { toDataURL } from 'qrcode';
import { newSecret, sealSecret, openSecret, matchCode, otpauthUri, newRecoveryCodes, hashRecovery } from '@/lib/totp';

/** Database side of login. Node runtime only (mongoose); middleware uses lib/auth and lib/access alone. */

export interface UserDoc {
  _id: unknown; username: string; passwordHash: string; role: Role; access: string[]; denied?: string[]; active: boolean; sessionVersion: number;
  failedLogins: number; lockedUntil: Date | null; lastLoginAt: Date | null; createdBy: string | null; createdAt: Date;
  totpEnabled?: boolean; totpSecret?: string | null; totpPending?: string | null; totpLastStep?: number | null;
  recoveryCodes?: string[]; require2fa?: boolean; updatedAt?: Date; passwordLeaked?: boolean;
}

/** What an authenticator app shows as the account's issuer. */
export const TOTP_ISSUER = 'TMC Portal';

/** A fresh secret for this user, kept as pending until a code confirms it. Returns what the setup screen shows. */
export async function startTotpSetup(u: UserDoc): Promise<{ qr: string; secret: string; account: string }> {
  const secret = newSecret();
  await dbConnect();
  await User.updateOne({ _id: u._id }, { $set: { totpPending: sealSecret(secret) } });
  const qr = await toDataURL(otpauthUri(TOTP_ISSUER, u.username, secret), { margin: 1, width: 220, errorCorrectionLevel: 'M' });
  // Grouped in fours, as authenticator apps print it, for typing in by hand
  return { qr, secret: secret.match(/.{1,4}/g)!.join(' '), account: u.username };
}

/**
 * Checks a 6-digit code against a sealed secret and records its step, so the same code cannot be used twice,
 * even by two requests at once. Returns whether it was accepted.
 */
export async function spendTotp(u: UserDoc, sealed: string | null | undefined, code: string): Promise<boolean> {
  const secret = openSecret(sealed);
  const step = secret ? matchCode(secret, code, Date.now(), u.totpLastStep ?? -1) : null;
  if (step == null) return false;
  const r = await User.updateOne(
    { _id: u._id, $or: [{ totpLastStep: null }, { totpLastStep: { $lt: step } }] },
    { $set: { totpLastStep: step } },
  );
  return r.modifiedCount === 1;
}

/** Uses up one recovery code. Returns whether it was one of this user's unused codes. */
export async function spendRecoveryCode(u: UserDoc, code: string): Promise<boolean> {
  const h = hashRecovery(code);
  if (!(u.recoveryCodes ?? []).includes(h)) return false;
  const r = await User.updateOne({ _id: u._id, recoveryCodes: h }, { $pull: { recoveryCodes: h } });
  return r.modifiedCount === 1;
}

/** Turns two-step sign-in on with the pending secret, and returns the recovery codes to show once. */
export async function enableTotp(u: UserDoc, opts: { endSessions?: boolean } = {}): Promise<string[]> {
  const { codes, hashes } = newRecoveryCodes();
  await User.updateOne({ _id: u._id }, {
    $set: { totpEnabled: true, totpSecret: u.totpPending, totpPending: null, recoveryCodes: hashes },
    ...(opts.endSessions ? { $inc: { sessionVersion: 1 } } : {}),
  });
  return codes;
}

/** A wrong code counts like a wrong password: five in a row lock the account. */
export async function countFailure(u: UserDoc): Promise<boolean> {
  const failed = (u.failedLogins ?? 0) + 1;
  const lock = failed >= MAX_FAILED;
  await User.updateOne({ _id: u._id }, lock
    ? { $set: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } }
    : { $set: { failedLogins: failed } });
  return lock;
}

export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;

export async function findUser(username: string): Promise<UserDoc | null> {
  await dbConnect();
  return User.findOne({ username: String(username).toLowerCase().trim() }).lean() as unknown as Promise<UserDoc | null>;
}

export const sessionOf = (u: UserDoc): Session & { sv: number } =>
  ({ username: u.username, role: u.role === 'admin' ? 'admin' : 'user', access: u.role === 'admin' ? [] : cleanAccess(u.access), denied: u.role === 'admin' ? [] : cleanDenied(u.denied), sv: u.sessionVersion });

export const clientOf = (request: Request) => ({
  ip: clientIp(request),
  userAgent: (request.headers.get('user-agent') ?? '').slice(0, 300),
});

/** Never throws: a history write must not break a login or an admin action. */
export async function record(request: Request, e: { username: string; type: string; ok: boolean; detail?: string; by?: string }) {
  try {
    await dbConnect();
    await LoginEvent.create({ ...e, ...clientOf(request) });
  } catch (err) { console.error('[auth] could not write history:', err); }
}

/**
 * The signed-in user as the database has them right now, or null when the
 * session is missing, the user is gone or disabled, or anything about them
 * changed since the cookie was issued.
 */
export async function currentUser(request: NextRequest): Promise<UserDoc | null> {
  const s = await getSession(request);
  if (!s) return null;
  const u = await findUser(s.username);
  return u && u.active && u.sessionVersion === s.sv ? u : null;
}

/**
 * The signed-in user for a server component or server action, read from the cookie and checked
 * against the database (disabled, deleted or changed since the cookie was issued: null).
 */
export async function userFromCookies(): Promise<UserDoc | null> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  const p = token ? await verifySessionToken(token) : null;
  if (!p || p.pending || typeof p.username !== 'string' || typeof p.sv !== 'number') return null;
  const u = await findUser(p.username);
  return u && u.active && u.sessionVersion === p.sv ? u : null;
}

/** For admin routes: checked against the database, not just the cookie. Returns the admin or a response to send. */
export async function requireAdmin(request: NextRequest): Promise<UserDoc | NextResponse> {
  const u = await currentUser(request);
  if (!u) {
    const res = NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    res.cookies.set(getExpiredCookieConfig());
    return res;
  }
  return u.role === 'admin' ? u : NextResponse.json({ error: 'Admins only' }, { status: 403 });
}

/** Attach a fresh session cookie for this user. */
export async function withSession<T extends NextResponse>(res: T, u: UserDoc): Promise<T> {
  res.cookies.set(getSessionCookieConfig(await createSessionToken(sessionOf(u))));
  return res;
}
