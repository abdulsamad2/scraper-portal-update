import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import dbConnect from '@/lib/dbConnect';
import { User, LoginEvent } from '@/models/userModel';
import { getSession, createSessionToken, getSessionCookieConfig, getExpiredCookieConfig } from '@/lib/auth';
import { cleanAccess, type Role, type Session } from '@/lib/access';

/** Database side of login. Node runtime only (mongoose); middleware uses lib/auth and lib/access alone. */

export interface UserDoc {
  _id: unknown; username: string; passwordHash: string; role: Role; access: string[]; active: boolean; sessionVersion: number;
  failedLogins: number; lockedUntil: Date | null; lastLoginAt: Date | null; createdBy: string | null; createdAt: Date;
}

export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;

export async function findUser(username: string): Promise<UserDoc | null> {
  await dbConnect();
  return User.findOne({ username: String(username).toLowerCase().trim() }).lean() as unknown as Promise<UserDoc | null>;
}

export const sessionOf = (u: UserDoc): Session & { sv: number } =>
  ({ username: u.username, role: u.role === 'admin' ? 'admin' : 'user', access: u.role === 'admin' ? [] : cleanAccess(u.access), sv: u.sessionVersion });

export const clientOf = (request: Request) => ({
  ip: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown',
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
