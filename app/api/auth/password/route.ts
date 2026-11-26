import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/dbConnect';
import { User } from '@/models/userModel';
import { readPending, pendingCookieConfig } from '@/lib/auth';
import { hashPassword, verifyPassword, newPasswordProblem, PasswordBusy } from '@/lib/password';
import { overLimit } from '@/lib/rateLimit';
import { findUser, record, withSession } from '@/lib/users';

export const dynamic = 'force-dynamic';

/**
 * The last step of signing in when the password was found in a data breach: choose a new one.
 * Reached only with a pending cookie issued after the password (and the code, when the account
 * has two-step sign-in) was right, so knowing the leaked password alone cannot change it.
 */
export async function POST(request: NextRequest) {
  const pending = await readPending(request);
  const expired = () => {
    const res = NextResponse.json({ error: 'Your sign-in timed out. Enter your password again.', restart: true }, { status: 401 });
    res.cookies.set(pendingCookieConfig(null));
    return res;
  };
  if (!pending || pending.step !== 'password') return expired();
  await dbConnect();
  const user = await findUser(pending.username);
  if (!user || !user.active || user.sessionVersion !== pending.sv || !user.passwordLeaked) return expired();
  if (overLimit(`pw-change:${user.username}`, 10, 15 * 60_000)) {
    return NextResponse.json({ error: 'Too many attempts. Wait 15 minutes and try again.' }, { status: 429 });
  }

  const body = await request.json().catch(() => ({}));
  const password = typeof body.password === 'string' ? body.password : '';
  try {
    const problem = await newPasswordProblem(password, user.username);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    if (await verifyPassword(password, user.passwordHash)) return NextResponse.json({ error: 'Choose a password different from the leaked one.' }, { status: 400 });

    // New password; other sessions end, since someone else may have used the leaked one
    const saved = await User.updateOne({ _id: user._id, sessionVersion: pending.sv, passwordLeaked: true }, {
      $set: { passwordHash: await hashPassword(password), passwordLeaked: false, failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
      $inc: { sessionVersion: 1 },
    });
    if (saved.modifiedCount !== 1) return expired(); // changed meanwhile, e.g. by a second request
  } catch (e) {
    if (e instanceof PasswordBusy) return NextResponse.json({ error: 'Busy right now. Try again in a minute.' }, { status: 503 });
    throw e;
  }
  await record(request, { username: user.username, type: 'password-changed', ok: true, detail: 'replaced a password found in data breaches' });
  await record(request, { username: user.username, type: 'login', ok: true, detail: 'after changing a leaked password' });
  const res = NextResponse.json({ success: true });
  res.cookies.set(pendingCookieConfig(null));
  return withSession(res, { ...user, sessionVersion: user.sessionVersion + 1 });
}
