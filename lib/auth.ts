import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { NextRequest, NextResponse } from 'next/server';
import { cleanAccess, cleanDenied, type Role, type Session } from './access';
import { trustTokenFits, TRUST_DAYS } from './trustToken';

/**
 * This module is imported by middleware.ts, which runs on the Edge runtime, so
 * everything here must be Edge-safe: jose, the Web Crypto it uses internally,
 * request cookies and process.env — no node: builtins.
 *
 * Password checking used to live here and pulled in node:crypto for
 * timingSafeEqual, which Next warned about on every request. It now lives in
 * lib/authCredentials.ts, which only the login route imports.
 */

const COOKIE_NAME = 'session_token';

/**
 * Get the JWT secret from environment variable.
 */
function getSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error('AUTH_SECRET environment variable is not set');
  }
  return new TextEncoder().encode(secret);
}

/**
 * Sessions are short and renewed from the database: /api/auth/me re-reads the
 * user and issues a new cookie, and the dashboard calls it every few minutes.
 * So a disabled user, or one whose access changed, is out at the next page load
 * and at the latest when this cookie runs out.
 */
export const SESSION_MINUTES = 30;

/** A signed token carrying who the user is, what they may open, and their session version. */
export async function createSessionToken(session: Session & { sv: number }): Promise<string> {
  return new SignJWT({ username: session.username, role: session.role, access: session.access, denied: session.denied ?? [], sv: session.sv } as JWTPayload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MINUTES}m`)
    .sign(getSecret());
}

/** The session in the request's cookie, or null. Tokens from before user accounts (no version) are refused. */
export async function getSession(request: NextRequest): Promise<(Session & { sv: number }) | null> {
  const token = request.cookies.get(COOKIE_NAME)?.value;
  const p = token ? await verifySessionToken(token) : null;
  // A half-finished sign-in (password right, code not yet given) is never a session
  if (!p || p.pending || typeof p.username !== 'string' || typeof p.sv !== 'number') return null;
  return { username: p.username, role: p.role === 'admin' ? 'admin' : 'user', access: cleanAccess(p.access), denied: cleanDenied(p.denied), sv: p.sv };
}

export async function getSessionRole(request: NextRequest): Promise<Role | null> {
  return (await getSession(request))?.role ?? null;
}

/**
 * Verify a JWT token and return its payload.
 * Returns null if the token is invalid or expired.
 */
export async function verifySessionToken(token: string): Promise<JWTPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecret());
    return payload;
  } catch {
    return null;
  }
}

/**
 * Whether the session cookie is marked Secure.
 *
 * A browser will not store a Secure cookie delivered over plain HTTP. The login
 * request succeeds, the cookie is silently dropped, and the next request bounces
 * straight back to /login — which reads as "login is broken" with nothing in the
 * logs to show for it.
 *
 * Set AUTH_COOKIE_SECURE=false when the portal really is served over HTTP, such
 * as an internal host with no certificate. That is a stopgap, not a fix: the
 * session token then travels in clear text and anyone on the network path can
 * lift it. Put TLS in front of the portal and remove the flag.
 */
function sessionCookieIsSecure(): boolean {
  const flag = process.env.AUTH_COOKIE_SECURE;
  if (flag === 'false' || flag === '0') return false;
  if (flag === 'true' || flag === '1') return true;
  return process.env.NODE_ENV === 'production';
}

/**
 * Get session cookie configuration.
 */
export function getSessionCookieConfig(token: string) {
  return {
    name: COOKIE_NAME,
    value: token,
    httpOnly: true,       // Not accessible from JavaScript
    secure: sessionCookieIsSecure(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: SESSION_MINUTES * 60,
  };
}

/**
 * Get an expired cookie config (for logout).
 */
export function getExpiredCookieConfig() {
  return {
    name: COOKIE_NAME,
    value: '',
    httpOnly: true,
    // Must match the cookie being cleared or the browser keeps the original.
    secure: sessionCookieIsSecure(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
  };
}

/**
 * Require authentication on an API route.
 * Returns a 401 NextResponse if not authenticated, or null if OK.
 */
export async function requireAuth(request: NextRequest): Promise<NextResponse | null> {
  const role = await getSessionRole(request);
  if (!role) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

/**
 * Between the password and the authenticator code: a five-minute token in its own cookie,
 * saying who got the password right and which step comes next. It opens nothing else.
 */
const PENDING_COOKIE = 'pending_2fa';
/** verify/setup: the authenticator code comes next. password: the password was found in a breach and must be changed. */
export type PendingStep = 'verify' | 'setup' | 'password';

export async function createPendingToken(p: { username: string; sv: number; step: PendingStep }): Promise<string> {
  return new SignJWT({ ...p, pending: true } as JWTPayload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(getSecret());
}

export async function readPending(request: NextRequest): Promise<{ username: string; sv: number; step: PendingStep } | null> {
  const token = request.cookies.get(PENDING_COOKIE)?.value;
  const p = token ? await verifySessionToken(token) : null;
  if (!p || p.pending !== true || typeof p.username !== 'string' || typeof p.sv !== 'number') return null;
  if (p.step !== 'verify' && p.step !== 'setup' && p.step !== 'password') return null;
  return { username: p.username, sv: p.sv, step: p.step };
}

export function pendingCookieConfig(token: string | null) {
  return { name: PENDING_COOKIE, value: token ?? '', httpOnly: true, secure: sessionCookieIsSecure(), sameSite: 'lax' as const, path: '/', maxAge: token ? 300 : 0 };
}

/** The seven-day memory of a correct code (lib/trustToken), as a cookie on this browser. */
const TRUST_COOKIE = 'trusted_2fa';

export const codeGivenRecently = (request: NextRequest, u: { username: string; sv: number }) =>
  trustTokenFits(request.cookies.get(TRUST_COOKIE)?.value, u);

export function trustCookieConfig(token: string) {
  return { name: TRUST_COOKIE, value: token, httpOnly: true, secure: sessionCookieIsSecure(), sameSite: 'lax' as const, path: '/', maxAge: TRUST_DAYS * 86400 };
}

export { createTrustToken } from './trustToken';
export { COOKIE_NAME };
