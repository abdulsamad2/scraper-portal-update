import { NextRequest, NextResponse } from 'next/server';
import { getExpiredCookieConfig } from '@/lib/auth';
import { currentUser, sessionOf, withSession } from '@/lib/users';
import { mustUseTwoStep, twoStepDueAt } from '@/lib/access';

export const dynamic = 'force-dynamic';

/**
 * Who am I, as the database has me now. Also renews the session: a user who is
 * still active gets a fresh cookie; one who was disabled, deleted or changed is
 * signed out here.
 */
export async function GET(request: NextRequest) {
  const user = await currentUser(request);
  if (!user) {
    const res = NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    res.cookies.set(getExpiredCookieConfig());
    return res;
  }
  const { username, role, access } = sessionOf(user);
  const twoStep = { enabled: !!user.totpEnabled, dueAt: mustUseTwoStep(user) ? Date.now() : twoStepDueAt(user.createdAt) };
  return withSession(NextResponse.json({ username, role, access, twoStep }), user);
}
