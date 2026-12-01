import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import dbConnect from '@/lib/dbConnect';
import { User } from '@/models/userModel';
import { validateCredentials } from '@/lib/authCredentials';
import { hashPassword, verifyPassword, PasswordBusy, timesLeaked } from '@/lib/password';
import { overLimit, clearLimit, clientIp } from '@/lib/rateLimit';
import { findUser, record, withSession, startTotpSetup, MAX_FAILED, LOCK_MINUTES } from '@/lib/users';
import { createPendingToken, pendingCookieConfig, codeGivenRecently } from '@/lib/auth';
import { mustUseTwoStep } from '@/lib/access';

// Checked when the username does not exist, so an unknown name costs the same time as a wrong password.
// Made at first use from random bytes nobody keeps: there is no fixed value in the code to look like a secret.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(24).toString('base64')));

// Attempts per 15 minutes. Per address (an office shares one), and per username, which still holds
// when an attacker rotates addresses, and covers usernames that do not exist.
const WINDOW_MS = 15 * 60 * 1000;
const PER_IP = 10, PER_NAME = 10;

export async function POST(request: NextRequest) {
  try {
    const ip = clientIp(request);
    const busy = () => NextResponse.json({ error: 'Too many sign-in attempts. Wait 15 minutes and try again.' }, { status: 429 });
    if (overLimit(`login-ip:${ip}`, PER_IP, WINDOW_MS)) return busy();

    const body = await request.json().catch(() => ({}));
    const username = typeof body.username === 'string' ? body.username.toLowerCase().trim().slice(0, 100) : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) {
      return NextResponse.json({ error: 'Username and password are required' }, { status: 400 });
    }
    if (overLimit(`login-name:${username}`, PER_NAME, WINDOW_MS)) return busy();

    // One answer for every failure, so the form never says which usernames exist
    const refuse = async (detail: string, type = 'failed') => {
      await record(request, { username, type, ok: false, detail });
      return NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });
    };

    // A field people never see: only a bot fills it. It gets the same answer as a wrong password.
    if (typeof body.website === 'string' && body.website) return refuse('hidden field filled: automated sign-in', 'bot');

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

    clearLimit(`login-name:${username}`);
    // A password already in breach lists must be changed. Remembered on the account, so it holds even when the list cannot be reached next time.
    if (!user.passwordLeaked && (await timesLeaked(password))) {
      await User.updateOne({ _id: user._id }, { $set: { passwordLeaked: true } });
      user.passwordLeaked = true;
      await record(request, { username, type: 'password-leaked', ok: false, detail: 'password found in data breaches; must change it' });
    }
    // Password right. With two-step sign-in on, required by an admin, or the account a week old, a code comes next.
    // Unless this browser gave a correct code in the last seven days: then the password is enough until those days run out.
    const codeRecent = !!user.totpEnabled && await codeGivenRecently(request, { username: user.username, sv: user.sessionVersion });
    if (!codeRecent && (user.totpEnabled || mustUseTwoStep(user))) {
      await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: null } });
      const step = user.totpEnabled ? 'verify' : 'setup';
      const res = NextResponse.json(step === 'verify' ? { twoFactor: 'verify' } : { twoFactor: 'setup', ...(await startTotpSetup(user)) });
      res.cookies.set(pendingCookieConfig(await createPendingToken({ username: user.username, sv: user.sessionVersion, step })));
      return res;
    }
    if (user.passwordLeaked) {
      await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: null } });
      const res = NextResponse.json({ mustChangePassword: true });
      res.cookies.set(pendingCookieConfig(await createPendingToken({ username: user.username, sv: user.sessionVersion, step: 'password' })));
      return res;
    }
    await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await record(request, { username, type: 'login', ok: true, ...(codeRecent ? { detail: 'code given on this browser in the last 7 days' } : {}) });
    return withSession(NextResponse.json({ success: true }), user);
  } catch (error) {
    if (error instanceof PasswordBusy) return NextResponse.json({ error: 'Signing in is busy right now. Try again in a minute.' }, { status: 503 });
    console.error('Login error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
