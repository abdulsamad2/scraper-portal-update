import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { SYNC_API_BASE } from '@/lib/orderSync';
import { tallyListings, type ApiListing, type ListingStatus, type StatusCounts } from '@/lib/listingStatus';

/**
 * The read behind lib/listingStatus.ts, every few hours. Read-only against Automatiq
 * (GET /inventories). One document per UTC day in listing_status, so a second
 * run the same day overwrites.
 */

const COLLECTION = 'listing_status';
const LEASE_ID = 'listing-status';
const PAGE = 5000;
/**
 * How often Automatiq is re-read. A read is about 100 requests over 15 minutes against a
 * limit of 100 a minute shared with the order sync. The check runs hourly and re-reads once the last
 * reading is over 2 hours old, so in practice a fresh reading lands every 2 to 3 hours; once a day
 * was too stale to act on (a marketplace can fall a day behind before the table shows it).
 */
const REFRESH_HOURS = Math.max(1, Number(process.env.LISTING_STATUS_EVERY_HOURS ?? 2));
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * One page of Automatiq's inventory list. A read is about 100 pages over 15 minutes,
 * so one timeout or rate-limit answer must not throw the other 99 away: each page
 * gets four tries, waiting as long as Automatiq asks on a 429.
 */
async function fetchPage(page: number, companyId: string, token: string): Promise<ApiListing[]> {
  let last: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(attempt * 15_000);
    try {
      const res = await fetch(`${SYNC_API_BASE}/inventories?limit=${PAGE}&page=${page}`, {
        headers: { 'X-Company-Id': companyId, 'X-Api-Token': token, Accept: 'application/json' },
        signal: AbortSignal.timeout(120_000), cache: 'no-store',
      });
      if (res.status === 429) {
        last = new Error(`Automatiq inventories page ${page}: rate limited`);
        await sleep(Math.min(Number(res.headers.get('retry-after')) || 30, 120) * 1000);
        continue;
      }
      // 4xx other than 429 will not get better by asking again
      if (res.status >= 400 && res.status < 500) throw Object.assign(new Error(`Automatiq inventories page ${page}: HTTP ${res.status}`), { final: true });
      if (!res.ok) { last = new Error(`Automatiq inventories page ${page}: HTTP ${res.status}`); continue; }
      return ((await res.json()) as { data?: ApiListing[] }).data ?? [];
    } catch (e) {
      if ((e as { final?: boolean })?.final) throw e;
      last = e;
    }
  }
  throw last;
}

/** Take today's snapshot unless one exists. Safe to call from every server process. */
export async function takeListingStatus(): Promise<{ skipped?: string; listings: number; ms: number }> {
  const t0 = Date.now();
  const companyId = process.env.SYNC_COMPANY_ID, token = process.env.SYNC_API_TOKEN;
  if (!companyId || !token) return { skipped: 'sync credentials not set', listings: 0, ms: 0 };
  await dbConnect();
  const db = mongoose.connection.db!;
  const today = day();
  // Fresh enough? One document per UTC day is kept, and a later read the same day replaces it.
  const latest = await db.collection(COLLECTION).find({}, { projection: { at: 1 } }).sort({ date: -1 }).limit(1).next() as { at?: Date } | null;
  if (latest?.at && Date.now() - new Date(latest.at).getTime() < REFRESH_HOURS * 3_600_000) return { skipped: 'read recently', listings: 0, ms: 0 };

  // One process at a time; the lease lapses on its own if the holder dies mid-run
  const now = new Date();
  try {
    const got = await db.collection<{ _id: string; until: Date }>('job_leases').findOneAndUpdate(
      { _id: LEASE_ID, until: { $lt: now } },
      { $set: { until: new Date(now.getTime() + 60 * 60_000), holder: `${process.pid}` } },
      { upsert: true, returnDocument: 'after' },
    );
    if (!got) return { skipped: 'another process is taking it', listings: 0, ms: 0 };
  } catch (e: unknown) {
    if ((e as { code?: number })?.code === 11000) return { skipped: 'another process is taking it', listings: 0, ms: 0 };
    throw e;
  }

  const rows: ApiListing[] = [];
  try {
    for (let page = 1; page <= 400; page++) {
      const data = await fetchPage(page, companyId, token);
      // Keep only what the tally reads: a page of full listings is several MB
      for (const r of data) rows.push({ inventory_id: r.inventory_id, event_id: r.event_id, exchanges: (r.exchanges ?? []).map((x) => ({ exchange: x.exchange, synced: x.synced, excluded: x.excluded, error: x.error })) });
      if (data.length < PAGE) break;
      // The limit is 100 requests a minute for the whole company; the order sync shares it
      await sleep(2000);
    }
  } catch (e) {
    // Give the lease back, or the next hourly check finds it still held and a whole day can pass with no snapshot
    await db.collection<{ _id: string; until: Date }>('job_leases').updateOne({ _id: LEASE_ID }, { $set: { until: new Date(0) } }).catch(() => {});
    throw e;
  }

  const t = tallyListings(rows);
  await db.collection(COLLECTION).replaceOne(
    { _id: today as unknown as never },
    { date: today, at: now, listings: t.listings, byEvent: [...t.byEvent], errors: t.errors },
    { upsert: true },
  );
  // A week is plenty: the scorecard reads only the latest
  await db.collection(COLLECTION).deleteMany({ date: { $lt: day(Date.now() - 7 * 86_400_000) } });
  return { listings: t.listings, ms: Date.now() - t0 };
}

/** The latest snapshot, or null before the first one. */
export async function loadListingStatus(): Promise<ListingStatus | null> {
  await dbConnect();
  const doc = await mongoose.connection.db!.collection(COLLECTION).find({}).sort({ date: -1 }).limit(1).next() as
    { date: string; at: Date; listings: number; byEvent: Array<[string, Record<string, StatusCounts>]>; errors: ListingStatus['errors'] } | null;
  return doc ? { date: doc.date, at: doc.at, listings: doc.listings, byEvent: new Map(doc.byEvent), errors: doc.errors ?? {} } : null;
}

const TIMER_KEY = '__listingStatusTimer__';

/** Check every hour and re-read when the last reading is older than REFRESH_HOURS; the first check runs a few minutes after boot. */
export function startListingStatus() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY]) return;
  const run = () => {
    takeListingStatus()
      .then((r) => { if (!r.skipped) console.log(`[listing-status] ${r.listings} listings in ${Math.round(r.ms / 1000)}s`); })
      .catch((e) => console.error('[listing-status] failed:', e?.message ?? e));
  };
  setTimeout(run, 5 * 60_000);
  g[TIMER_KEY] = setInterval(run, 60 * 60_000);
}
