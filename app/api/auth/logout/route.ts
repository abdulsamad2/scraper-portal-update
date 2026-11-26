import { NextRequest, NextResponse } from 'next/server';
import { getExpiredCookieConfig, getSession, pendingCookieConfig } from '@/lib/auth';
import { record } from '@/lib/users';

export async function POST(request: NextRequest) {
  const session = await getSession(request);
  if (session) await record(request, { username: session.username, type: 'logout', ok: true });
  const response = NextResponse.json({ success: true });
  response.cookies.set(getExpiredCookieConfig());
  response.cookies.set(pendingCookieConfig(null));
  return response;
}

/** Used by the dashboard when a session is no longer valid: clears the cookies and goes to the sign-in page. */
export async function GET(request: NextRequest) {
  const response = NextResponse.redirect(new URL('/login', request.url));
  response.cookies.set(getExpiredCookieConfig());
  response.cookies.set(pendingCookieConfig(null));
  return response;
}
