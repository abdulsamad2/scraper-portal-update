import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/dbConnect';
import { User } from '@/models/userModel';
import { newRecoveryCodes } from '@/lib/totp';
import { overLimit } from '@/lib/rateLimit';
import { mustUseTwoStep, twoStepDueAt } from '@/lib/access';
import { currentUser, findUser, record, withSession, startTotpSetup, spendTotp, enableTotp } from '@/lib/users';

export const dynamic = 'force-dynamic';

/**
 * Two-step sign-in for the signed-in user: see whether it is on, set it up, turn it off,
 * or get new recovery codes. Every change past setup needs a current code from the app.
 */
export async function GET(request: NextRequest) {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  return NextResponse.json({
    enabled: !!user.totpEnabled, required: mustUseTwoStep(user), requiredByAdmin: !!user.require2fa,
    dueAt: twoStepDueAt(user.createdAt), recoveryLeft: user.recoveryCodes?.length ?? 0,
  });
}

export async function POST(request: NextRequest) {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  await dbConnect();
  const body = await request.json().catch(() => ({}));
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const wrong = () => NextResponse.json({ error: 'That code is not right. Check the app and try the newest code.' }, { status: 400 });
  // Codes typed here are not counted by the sign-in lock, so without this a stolen session could guess its way to turning two-step sign-in off
  if (overLimit(`self-code:${user.username}`, 10, 15 * 60_000)) {
    return NextResponse.json({ error: 'Too many attempts. Wait 15 minutes and try again.' }, { status: 429 });
  }

  switch (body.action) {
    case 'start': {
      if (user.totpEnabled) return NextResponse.json({ error: 'Two-step sign-in is already on.' }, { status: 400 });
      return NextResponse.json(await startTotpSetup(user));
    }
    case 'enable': {
      if (user.totpEnabled) return NextResponse.json({ error: 'Two-step sign-in is already on.' }, { status: 400 });
      if (!(await spendTotp(user, user.totpPending, code))) return wrong();
      // Other sessions end; this one is renewed below
      const recoveryCodes = await enableTotp(user, { endSessions: true });
      await record(request, { username: user.username, type: 'user-updated', ok: true, detail: 'turned on two-step sign-in', by: user.username });
      return withSession(NextResponse.json({ success: true, recoveryCodes }), (await findUser(user.username))!);
    }
    case 'disable': {
      if (!user.totpEnabled) return NextResponse.json({ success: true });
      if (mustUseTwoStep(user)) return NextResponse.json({ error: user.require2fa ? 'An admin requires two-step sign-in for your account, so it cannot be turned off.' : 'Two-step sign-in is required for every account after its first week, so it cannot be turned off.' }, { status: 403 });
      if (!(await spendTotp(user, user.totpSecret, code))) return wrong();
      await User.updateOne({ _id: user._id }, {
        $set: { totpEnabled: false, totpSecret: null, totpPending: null, totpLastStep: null, recoveryCodes: [] },
        $inc: { sessionVersion: 1 },
      });
      await record(request, { username: user.username, type: 'user-updated', ok: true, detail: 'turned off two-step sign-in', by: user.username });
      return withSession(NextResponse.json({ success: true }), (await findUser(user.username))!);
    }
    case 'new-recovery': {
      if (!user.totpEnabled) return NextResponse.json({ error: 'Two-step sign-in is off.' }, { status: 400 });
      if (!(await spendTotp(user, user.totpSecret, code))) return wrong();
      const { codes, hashes } = newRecoveryCodes();
      await User.updateOne({ _id: user._id }, { $set: { recoveryCodes: hashes } });
      await record(request, { username: user.username, type: 'user-updated', ok: true, detail: 'new recovery codes', by: user.username });
      return NextResponse.json({ success: true, recoveryCodes: codes });
    }
    default:
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
  }
}
