import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/dbConnect';
import { DropWatchAlert } from '@/models/dropWatchModel';
import { requireAuth } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * Watch-area alerts newer than `since` (ms), for the pop-up every portal page shows. One small indexed read, no
 * writes. The caller passes back `now` as its next `since`, so the server's clock decides what is new.
 */
export async function GET(req: NextRequest) {
  const authError = await requireAuth(req);
  if (authError) return authError;
  const now = Date.now();
  const asked = Number(req.nextUrl.searchParams.get('since'));
  // Never further back than ten minutes: a tab left open overnight does not replay the night
  const since = Number.isFinite(asked) && asked > now - 10 * 60_000 ? asked : now - 60_000;
  await dbConnect();
  const alerts = await DropWatchAlert.find({ at: { $gt: new Date(since) } }, { text: 1, at: 1 }).sort({ at: -1 }).limit(10).lean() as unknown as Array<{ _id: string; text: string; at: Date }>;
  return NextResponse.json({ now, alerts: alerts.map((a) => ({ id: a._id, text: a.text, at: a.at })) });
}
