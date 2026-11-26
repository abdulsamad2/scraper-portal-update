import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import dbConnect from '@/lib/dbConnect';
import { User } from '@/models/userModel';
import { validateCredentials } from '@/lib/authCredentials';
import { hashPassword, verifyPassword } from '@/lib/password';
import { findUser, record, withSession, startTotpSetup, MAX_FAILED, LOCK_MINUTES } from '@/lib/users';
import { createPendingToken, pendingCookieConfig } from '@/lib/auth';
import { mustUseTwoStep } from '@/lib/access';

// Checked when the username does not exist, so an unknown name costs the same time as a wrong password.
// Made at first use from random bytes nobody keeps: there is no fixed value in the code to look like a secret.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(24).toString('base64')));

// Simple in-memory rate limiter for login attempts
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);

  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }

  entry.count++;
  if (entry.count > MAX_ATTEMPTS) {
    return true;
  }
  return false;
}

// Periodically clean up expired entries (every 10 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of loginAttempts) {
    if (now > entry.resetAt) loginAttempts.delete(ip);
  }
}, 10 * 60 * 1000);

export async function POST(request: Request) {
  try {
    // Rate limiting by IP
    const forwarded = request.headers.get('x-forwarded-for');
    const ip = forwarded?.split(',')[0]?.trim() || 'unknown';

    if (isRateLimited(ip)) {
      return NextResponse.json(
        { error: 'Too many login attempts. Please try again later.' },
        { status: 429 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const username = typeof body.username === 'string' ? body.username.toLowerCase().trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return NextResponse.json({ error: 'Username and password are required' }, { status: 400 });
    }

    // One answer for every failure, so the form never says which usernames exist
    const refuse = async (detail: string, type = 'failed') => {
      await record(request, { username, type, ok: false, detail });
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    };

    await dbConnect();
    let user = await findUser(username);

    // First run only: with no accounts yet, the login from the env file becomes the first admin.
    // Once any account exists the env login is never accepted again.
    if (!user && (await User.estimatedDocumentCount()) === 0 && validateCredentials(body.username, password)) {
      await User.create({ username, passwordHash: await hashPassword(password), role: 'admin', createdBy: 'first login' });
      user = await findUser(username);
      await record(request, { username, type: 'user-created', ok: true, detail: 'first admin, from the env login', by: 'first login' });
    }

    if (!user) {
      await verifyPassword(password, await getDummyHash());
      return refuse('unknown username');
    }
    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) return refuse('locked', 'locked');
    if (!(await verifyPassword(password, user.passwordHash))) {
      const failed = (user.failedLogins ?? 0) + 1;
      const lock = failed >= MAX_FAILED;
      await User.updateOne({ _id: user._id }, lock
        ? { $set: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } }
        : { $set: { failedLogins: failed } });
      return refuse(lock ? `wrong password, locked for ${LOCK_MINUTES} minutes` : 'wrong password', lock ? 'locked' : 'failed');
    }
    if (!user.active) return refuse('account disabled');

    loginAttempts.delete(ip);
    // Password right. With two-step sign-in on, required by an admin, or the account a week old, a code comes next.
    if (user.totpEnabled || mustUseTwoStep(user)) {
      await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: null } });
      const step = user.totpEnabled ? 'verify' : 'setup';
      const res = NextResponse.json(step === 'verify' ? { twoFactor: 'verify' } : { twoFactor: 'setup', ...(await startTotpSetup(user)) });
      res.cookies.set(pendingCookieConfig(await createPendingToken({ username: user.username, sv: user.sessionVersion, step })));
      return res;
    }
    await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await record(request, { username, type: 'login', ok: true });
    return withSession(NextResponse.json({ success: true }), user);
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
