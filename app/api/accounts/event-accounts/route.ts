import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import dbConnect from '@/lib/dbConnect';
import { accountsForEvent } from '@/lib/eventAccounts';

export const revalidate = 0;

/**
 * GET /api/accounts/event-accounts?event=<name>&date=<iso>
 * Instant lookup from local MongoDB — no external API calls.
 */
export async function GET(request: NextRequest) {
  const authError = await requireAuth(request);
  if (authError) return authError;

  const eventName = request.nextUrl.searchParams.get('event');
  const eventDate = request.nextUrl.searchParams.get('date');
  if (!eventName || eventName === '__warmup__') {
    return NextResponse.json({ accounts: [], eventName });
  }

  try {
    await dbConnect();
    const accounts = await accountsForEvent(eventName, eventDate);

    return NextResponse.json({
      accounts,
      eventName,
      totalMatches: accounts.reduce((s: number, a: { tickets: number }) => s + a.tickets, 0),
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
