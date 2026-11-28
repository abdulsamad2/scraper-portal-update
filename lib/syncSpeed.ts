import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { SyncCheck } from '@/models/syncCheckModel';
import { Order } from '@/models/orderModel';
import { readMarkets, utc, type Exchange, type Market } from '@/lib/syncSpeedRules';
import { cached } from '@/lib/serverCache';

/**
 * How fast an upload reaches each marketplace. Each CSV build hands over a few listings it shipped for the first
 * time and a few it stopped shipping (lib/orderOrigin), plus every drop that joined (lib/dropJoins). This job
 * reads each one back from SeatScouts a few times over the next two hours:
 *   add:    build → SeatScouts took it in (pos_updated_at) → each marketplace confirmed it (synced_at)
 *   remove: build → each marketplace shows it deleted, or SeatScouts stops returning it (an upper bound)
 * A removed listing that has an order was sold, not pulled; it is marked "sold" and left out of removal speed.
 */

const SYNC_API = process.env.SYNC_API_BASE_URL || 'https://app.sync.automatiq.com/sync/api';
const EVERY_MS = 60_000;
const PER_RUN = Number(process.env.SYNC_CHECK_PER_RUN ?? 6); // a few calls a minute, far under the 100/min limit
const RETRY_MIN = [3, 10, 30, 90];
const LEASE_ID = 'sync-speed';

export async function queueSyncChecks(added: number[], removed: number[], at: Date, drop = false): Promise<void> {
  const docs = [
    ...added.map((inventoryId) => ({ inventoryId, kind: 'add', at, drop })),
    ...removed.map((inventoryId) => ({ inventoryId, kind: 'remove', at })),
  ].map((d) => ({ ...d, nextAt: new Date(at.getTime() + RETRY_MIN[0] * 60_000) }));
  if (docs.length) await SyncCheck.insertMany(docs, { ordered: false }).catch((e) => console.error('[sync-speed] could not queue checks:', e?.message ?? e));
}

async function checkOne(c: { _id: unknown; inventoryId: number; kind: 'add' | 'remove'; at: Date; attempts: number }, headers: Record<string, string>) {
  const res = await fetch(`${SYNC_API}/inventories?inventory_id=${c.inventoryId}&include_deleted=true&limit=1`, { headers, cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (res.status === 429) return; // try again next run
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const inv = ((await res.json()) as { data?: Array<{ pos_updated_at?: string; exchanges?: Exchange[] }> }).data?.[0];
  const attempts = c.attempts + 1;
  const last = attempts >= RETRY_MIN.length;
  const next = new Date(Date.now() + (RETRY_MIN[attempts] ?? 0) * 60_000);
  if (!inv) {
    if (c.kind === 'remove') {
      // Gone from SeatScouts. Sold listings vanish this way too, so check for an order before counting it.
      const sold = await Order.exists({ custom_inventory_id: String(c.inventoryId) });
      await SyncCheck.updateOne({ _id: c._id }, { $set: { goneAt: new Date(), attempts, done: true, ...(sold ? { markets: [{ market: '*', state: 'sold' }] } : {}) } });
    } else {
      // Never reached SeatScouts, or already sold; give up after the last try
      await SyncCheck.updateOne({ _id: c._id }, { $set: { attempts, nextAt: next, done: last } });
    }
    return;
  }
  const markets = readMarkets(c.kind, new Date(c.at), inv.exchanges ?? []);
  const waiting = markets.some((m) => m.state === 'pending');
  await SyncCheck.updateOne({ _id: c._id }, { $set: { ingestedAt: utc(inv.pos_updated_at), markets, attempts, nextAt: next, done: !waiting || last } });
}

export async function runSyncChecks(): Promise<{ skipped?: string; checked: number }> {
  const companyId = process.env.SYNC_COMPANY_ID, token = process.env.SYNC_API_TOKEN;
  if (!companyId || !token) return { skipped: 'sync credentials not set', checked: 0 };
  await dbConnect();
  const now = Date.now();
  try {
    await mongoose.connection.db!.collection<{ _id: string; until: Date }>('job_leases').findOneAndUpdate(
      { _id: LEASE_ID, until: { $lt: new Date(now) } }, { $set: { until: new Date(now + EVERY_MS - 5_000) } }, { upsert: true });
  } catch (e: unknown) {
    if ((e as { code?: number })?.code === 11000) return { skipped: 'another process has it', checked: 0 };
    throw e;
  }
  // Drop checks first: they are the ones the Drops page shows
  const due = await SyncCheck.find({ done: false, nextAt: { $lte: new Date(now) } }).sort({ drop: -1, nextAt: 1 }).limit(PER_RUN).lean() as unknown as Array<{ _id: unknown; inventoryId: number; kind: 'add' | 'remove'; at: Date; attempts: number }>;
  const headers = { 'X-Company-Id': companyId, 'X-Api-Token': token };
  for (const c of due) await checkOne(c, headers).catch((e) => console.error(`[sync-speed] check ${c.inventoryId} failed:`, e?.message ?? e));
  return { checked: due.length };
}

const TIMER_KEY = '__syncSpeedTimer__';
export function startSyncChecks() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || process.env.SYNC_CHECKS === '0') return;
  const run = () => { runSyncChecks().catch((e) => console.error('[sync-speed] failed:', e?.message ?? e)); };
  setTimeout(run, 2 * 60_000);
  g[TIMER_KEY] = setInterval(run, EVERY_MS);
}

/* ─────────────────────────────── reading it back ─────────────────────────────── */

const quant = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };

export interface MarketSpeed {
  market: string;
  live: { n: number; p50: number | null; p90: number | null };
  removed: { n: number; p50: number | null; p90: number | null };
  pendingAdds: number; errors: number; excluded: number; feed: number;
}

/** Per marketplace: minutes from our build to live, and to removed, over the last `days`. */
type SpeedStats = { checks: number; ingest: { n: number; p50: number | null; p90: number | null }; gone: { n: number; p50: number | null }; markets: MarketSpeed[] };

/** Kept two minutes: the checks only move once a minute. */
export function syncSpeedStats(days = 7): Promise<SpeedStats> {
  return cached(`sync-speed:${days}`, 2 * 60_000, () => readSpeedStats(days));
}

async function readSpeedStats(days: number): Promise<SpeedStats> {
  await dbConnect();
  const checks = await SyncCheck.find({ createdAt: { $gte: new Date(Date.now() - days * 86400_000) }, attempts: { $gt: 0 } }).lean() as unknown as Array<{ kind: string; at: Date; ingestedAt?: Date; goneAt?: Date; markets?: Market[] }>;
  const ingest: number[] = [], gone: number[] = [];
  const by = new Map<string, { live: number[]; removed: number[]; pendingAdds: number; errors: number; excluded: number; feed: number }>();
  for (const c of checks) {
    if (c.markets?.some((m) => m.state === 'sold')) continue; // a sale, not a pull
    if (c.kind === 'add' && c.ingestedAt) ingest.push((new Date(c.ingestedAt).getTime() - new Date(c.at).getTime()) / 60_000);
    if (c.kind === 'remove' && c.goneAt) gone.push((new Date(c.goneAt).getTime() - new Date(c.at).getTime()) / 60_000);
    for (const m of c.markets ?? []) {
      const s = by.get(m.market) ?? by.set(m.market, { live: [], removed: [], pendingAdds: 0, errors: 0, excluded: 0, feed: 0 }).get(m.market)!;
      if (m.state === 'live' && m.lagMin != null) s.live.push(m.lagMin);
      else if (m.state === 'removed' && m.lagMin != null) s.removed.push(m.lagMin);
      else if (m.state === 'pending' && c.kind === 'add') s.pendingAdds++;
      else if (m.state === 'error') s.errors++;
      else if (m.state === 'excluded') s.excluded++;
      else if (m.state === 'feed') s.feed++;
    }
  }
  return {
    checks: checks.length,
    ingest: { n: ingest.length, p50: quant(ingest, 0.5), p90: quant(ingest, 0.9) },
    gone: { n: gone.length, p50: quant(gone, 0.5) },
    markets: [...by].map(([market, s]) => ({
      market,
      live: { n: s.live.length, p50: quant(s.live, 0.5), p90: quant(s.live, 0.9) },
      removed: { n: s.removed.length, p50: quant(s.removed, 0.5), p90: quant(s.removed, 0.9) },
      pendingAdds: s.pendingAdds, errors: s.errors, excluded: s.excluded, feed: s.feed,
    })).sort((a, b) => b.live.n - a.live.n),
  };
}

/** The latest add check for each of these listings: when it went live on each marketplace. */
export async function liveTimesFor(inventoryIds: number[]): Promise<Map<number, Market[]>> {
  if (inventoryIds.length === 0) return new Map();
  await dbConnect();
  const cs = await SyncCheck.find({ inventoryId: { $in: inventoryIds }, kind: 'add' }, { inventoryId: 1, markets: 1 }).sort({ createdAt: 1 }).lean() as unknown as Array<{ inventoryId: number; markets?: Market[] }>;
  return new Map(cs.map((c) => [c.inventoryId, c.markets ?? []]));
}
