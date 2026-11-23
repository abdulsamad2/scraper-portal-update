import { NextRequest, NextResponse } from 'next/server';
import { getExpiredCookieConfig, getSession } from '@/lib/auth';
import { record } from '@/lib/users';

export async function POST(request: NextRequest) {
  const session = await getSession(request);
  if (session) await record(request, { username: session.username, type: 'logout', ok: true });
  const response = NextResponse.json({ success: true });
  response.cookies.set(getExpiredCookieConfig());
  return response;
}
