import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/dbConnect';
import { User } from '@/models/userModel';
import { readPending, pendingCookieConfig, createPendingToken, createTrustToken, trustCookieConfig } from '@/lib/auth';
import { overLimit, clientIp } from '@/lib/rateLimit';
import { findUser, record, withSession, spendTotp, spendRecoveryCode, enableTotp, countFailure } from '@/lib/users';

export const dynamic = 'force-dynamic';

/**
 * The second step of signing in. The password step left a five-minute pending cookie; this takes
 * the code from the authenticator app (or a recovery code) and only then issues the session.
 * For an account an admin requires to use two-step sign-in, it also confirms the app being set up.
 */
export async function POST(request: NextRequest) {
  const pending = await readPending(request);
  const expired = () => {
    const res = NextResponse.json({ error: 'Your sign-in timed out. Enter your password again.', restart: true }, { status: 401 });
    res.cookies.set(pendingCookieConfig(null));
    return res;
  };
  if (!pending || pending.step === 'password') return expired();
  // On top of the per-account lock: one address guessing codes for many half-signed-in accounts
  if (overLimit(`code-ip:${clientIp(request)}`, 20, 15 * 60_000)) {
    return NextResponse.json({ error: 'Too many attempts. Wait 15 minutes and try again.' }, { status: 429 });
  }
  await dbConnect();
  const user = await findUser(pending.username);
  // Changed since the password was checked (disabled, reset, deleted): start over
  if (!user || !user.active || user.sessionVersion !== pending.sv) return expired();
  if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
    return NextResponse.json({ error: 'Too many wrong codes. Try again in 15 minutes or ask an admin to unlock you.' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const recovery = body.recovery === true;

  let ok = false;
  let recoveryCodes: string[] | undefined;
  if (pending.step === 'verify') {
    ok = recovery ? await spendRecoveryCode(user, code) : await spendTotp(user, user.totpSecret, code);
  } else if (!recovery && await spendTotp(user, user.totpPending, code)) {
    recoveryCodes = await enableTotp(user);
    ok = true;
  }

  if (!ok) {
    const locked = await countFailure(user);
    await record(request, { username: user.username, type: locked ? 'locked' : 'failed', ok: false, detail: recovery ? 'wrong recovery code' : 'wrong authenticator code' });
    return NextResponse.json({ error: recovery ? 'That recovery code is not right, or was already used.' : 'That code is not right. Check the app and try the newest code.' }, { status: 401 });
  }

  // The code was right: this browser is not asked for one again for seven days
  const trust = trustCookieConfig(await createTrustToken({ username: user.username, sv: user.sessionVersion }));
  if (user.passwordLeaked) {
    await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: null } });
    const res = NextResponse.json({ mustChangePassword: true, ...(recoveryCodes ? { recoveryCodes } : {}) });
    res.cookies.set(pendingCookieConfig(await createPendingToken({ username: user.username, sv: user.sessionVersion, step: 'password' })));
    res.cookies.set(trust);
    return res;
  }
  await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  await record(request, {
    username: user.username, type: 'login', ok: true,
    detail: recoveryCodes ? 'set up two-step sign-in' : recovery ? `recovery code used, ${Math.max(0, (user.recoveryCodes?.length ?? 1) - 1)} left` : 'with authenticator code',
  });
  const res = NextResponse.json({ success: true, ...(recoveryCodes ? { recoveryCodes } : {}) });
  res.cookies.set(pendingCookieConfig(null));
  res.cookies.set(trust);
  return withSession(res, user);
}
