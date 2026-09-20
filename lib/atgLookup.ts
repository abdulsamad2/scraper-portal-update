import dbConnect from '@/lib/dbConnect';
import { AtgLookup } from '@/models/atgEventModel';
import { canonicalAtgUrl, type AtgLookupResult, type AtgPerformanceOption } from '@/lib/atg';

/**
 * Ask the ATG scraper which performances a show has coming up.
 *
 * Server-only. The portal does not call ATG itself — every request would come
 * from the portal's own IP — so it drops a request into `atg_lookups` and waits
 * for the running scraper to answer on the same row, usually within a few
 * seconds. This is also how the portal knows a URL is a real show.
 *
 * An answer for the same show from the last `maxAgeMs` is reused, so loading the
 * list and then saving does not ask ATG twice.
 */
export async function lookupAtgShow(
  rawUrl: string,
  { maxAgeMs = 60_000, waitMs = 30_000 }: { maxAgeMs?: number; waitMs?: number } = {}
): Promise<AtgLookupResult> {
  const url = canonicalAtgUrl(rawUrl);
  if (!url) return { error: 'Enter an ATG show URL, e.g. https://us.atgtickets.com/events/show-name/venue-name/' };

  await dbConnect();

  const recent = await AtgLookup.findOne(
    { URL: url, status: 'done', answeredAt: { $gte: new Date(Date.now() - maxAgeMs) } },
    null,
    { sort: { answeredAt: -1 } }
  ).lean().maxTimeMS(5000);
  if (recent) return toResult(recent);

  const request = await AtgLookup.create({ URL: url, status: 'pending' });
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700));
    const row = await AtgLookup.findById(request._id).lean().maxTimeMS(5000);
    if (!row) break;
    const status = (row as { status?: string }).status;
    if (status === 'done' || status === 'error') return toResult(row);
  }

  return {
    error:
      'The ATG scraper did not answer. Check that it is running (pm2 status atg-scraper) ' +
      'and connected to the same database as the portal, then try again.',
  };
}

function toResult(row: unknown): AtgLookupResult {
  const r = row as {
    status?: string;
    error?: string;
    show?: { titleSlug: string; venueSlug: string; url: string; title?: string | null; venue?: string | null; timeZone?: string | null };
    performances?: { Event_DateTime: Date | string; performanceId: string; description?: string | null; soldOut?: boolean }[];
  };
  if (r.status !== 'done' || !r.show) return { error: r.error || 'ATG lookup failed' };
  return {
    show: {
      titleSlug: r.show.titleSlug,
      venueSlug: r.show.venueSlug,
      url: r.show.url,
      title: r.show.title ?? null,
      venue: r.show.venue ?? null,
      timeZone: r.show.timeZone ?? null,
    },
    performances: (r.performances || []).map(
      (p): AtgPerformanceOption => ({
        Event_DateTime: new Date(p.Event_DateTime).toISOString(),
        performanceId: p.performanceId,
        description: p.description ?? null,
        soldOut: Boolean(p.soldOut),
      })
    ),
  };
}
