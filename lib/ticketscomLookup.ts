import dbConnect from '@/lib/dbConnect';
import { TcLookup } from '@/models/tcEventModel';
import { canonicalTicketscomUrl, type TicketscomLookupResult } from '@/lib/ticketscom';

/**
 * Ask the tickets.com scraper what an event URL points at.
 *
 * Server-only. The portal does not call tickets.com itself — Akamai sits in
 * front, and every request would come from the portal's own IP — so it drops a
 * request into `tc_lookups` and waits for the running scraper to answer on the
 * same row, usually within a few seconds. This is also how the portal knows a
 * URL is a real, upcoming event.
 *
 * An answer for the same event from the last `maxAgeMs` is reused, so loading
 * the event and then saving does not ask tickets.com twice.
 */
export async function lookupTicketscomEvent(
  rawUrl: string,
  { maxAgeMs = 60_000, waitMs = 30_000 }: { maxAgeMs?: number; waitMs?: number } = {}
): Promise<TicketscomLookupResult> {
  const url = canonicalTicketscomUrl(rawUrl);
  if (!url) return { error: 'Enter a tickets.com event URL, e.g. https://www.tickets.com/events/64A384' };

  await dbConnect();

  const recent = await TcLookup.findOne(
    { URL: url, status: 'done', answeredAt: { $gte: new Date(Date.now() - maxAgeMs) } },
    null,
    { sort: { answeredAt: -1 } }
  ).lean().maxTimeMS(5000);
  if (recent) return toResult(recent);

  const request = await TcLookup.create({ URL: url, status: 'pending' });
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700));
    const row = await TcLookup.findById(request._id).lean().maxTimeMS(5000);
    if (!row) break;
    const status = (row as { status?: string }).status;
    if (status === 'done' || status === 'error') return toResult(row);
  }

  return {
    error:
      'The tickets.com scraper did not answer. Check that it is running (pm2 status ticketscom-scraper) ' +
      'and connected to the same database as the portal, then try again.',
  };
}

function toResult(row: unknown): TicketscomLookupResult {
  const r = row as {
    status?: string;
    error?: string;
    event?: {
      eventCode: string;
      eventId?: number | null;
      url: string;
      title?: string | null;
      venue?: string | null;
      city?: string | null;
      state?: string | null;
      Event_DateTime?: Date | string | null;
      listings?: number;
    };
  };
  if (r.status !== 'done' || !r.event) return { error: r.error || 'tickets.com lookup failed' };
  const e = r.event;
  return {
    event: {
      eventCode: e.eventCode,
      eventId: e.eventId ?? null,
      url: e.url,
      title: e.title ?? null,
      venue: e.venue ?? null,
      city: e.city ?? null,
      state: e.state ?? null,
      Event_DateTime: e.Event_DateTime ? new Date(e.Event_DateTime).toISOString() : null,
      listings: e.listings ?? 0,
    },
  };
}
