import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { ConsecutiveGroup } from '@/models/seatModel';
import { ticketTypeOf } from '@/lib/scorecard';

/**
 * Once a day, what every event has listed: listings, seats, our price and the
 * Ticketmaster cost, by ticket type. Our listings mirror what Ticketmaster has,
 * so seats falling while we do not sell means buyers exist but not for us;
 * seats flat means nobody wants the event.
 *
 * One document per event per UTC day in inventory_snapshots, _id "YYYY-MM-DD:mapping_id",
 * so a second run on the same day overwrites instead of doubling up.
 */

export interface InventorySnapshot {
  _id: string;
  date: string;
  at: Date;
  mapping_id: string;
  listings: number;
  seats: number;
  sections: number;
  minPrice: number | null;
  avgPrice: number | null;
  minCost: number | null;
  avgCost: number | null;
  byType: Record<string, { listings: number; seats: number }>;
}

const COLLECTION = 'inventory_snapshots';
const LEASE_ID = 'inventory-snapshot';
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);

/** Take today's snapshot unless one exists. Safe to call from every server process. */
export async function takeInventorySnapshot(): Promise<{ skipped?: string; events: number; ms: number }> {
  const t0 = Date.now();
  await dbConnect();
  const db = mongoose.connection.db!;
  const today = day();
  if (await db.collection(COLLECTION).findOne({ date: today }, { projection: { _id: 1 } })) return { skipped: 'already taken today', events: 0, ms: 0 };

  // One process at a time; the lease lapses on its own if the holder dies mid-run
  const now = new Date();
  try {
    const got = await db.collection<{ _id: string; until: Date }>('job_leases').findOneAndUpdate(
      { _id: LEASE_ID, until: { $lt: now } },
      { $set: { until: new Date(now.getTime() + 30 * 60_000), holder: `${process.pid}` } },
      { upsert: true, returnDocument: 'after' },
    );
    if (!got) return { skipped: 'another process is taking it', events: 0, ms: 0 };
  } catch (e: unknown) {
    if ((e as { code?: number })?.code === 11000) return { skipped: 'another process is taking it', events: 0, ms: 0 };
    throw e;
  }

  const groups = await ConsecutiveGroup.aggregate([
    { $group: {
      _id: { m: '$mapping_id', t: '$inventory.tags' },
      listings: { $sum: 1 },
      seats: { $sum: '$inventory.quantity' },
      minPrice: { $min: '$inventory.listPrice' }, sumPrice: { $sum: '$inventory.listPrice' },
      minCost: { $min: '$inventory.cost' }, sumCost: { $sum: '$inventory.cost' },
      sections: { $addToSet: '$inventory.section' },
    } },
  ]).allowDiskUse(true) as Array<{ _id: { m: string | null; t: string | null }; listings: number; seats: number; minPrice: number | null; sumPrice: number; minCost: number | null; sumCost: number; sections: string[] }>;

  const byEvent = new Map<string, InventorySnapshot & { _sumPrice: number; _sumCost: number; _sections: Set<string> }>();
  for (const g of groups) {
    const m = String(g._id.m ?? '');
    if (!m) continue;
    const s = byEvent.get(m) ?? byEvent.set(m, {
      _id: `${today}:${m}`, date: today, at: now, mapping_id: m, listings: 0, seats: 0, sections: 0,
      minPrice: null, avgPrice: null, minCost: null, avgCost: null, byType: {}, _sumPrice: 0, _sumCost: 0, _sections: new Set(),
    }).get(m)!;
    s.listings += g.listings;
    s.seats += g.seats ?? 0;
    s._sumPrice += g.sumPrice ?? 0;
    s._sumCost += g.sumCost ?? 0;
    if (g.minPrice != null) s.minPrice = s.minPrice == null ? g.minPrice : Math.min(s.minPrice, g.minPrice);
    if (g.minCost != null) s.minCost = s.minCost == null ? g.minCost : Math.min(s.minCost, g.minCost);
    for (const sec of g.sections ?? []) s._sections.add(String(sec));
    const type = ticketTypeOf(g._id.t) ?? 'Untagged';
    const bt = s.byType[type] ?? (s.byType[type] = { listings: 0, seats: 0 });
    bt.listings += g.listings;
    bt.seats += g.seats ?? 0;
  }

  const docs: InventorySnapshot[] = [...byEvent.values()].map(({ _sumPrice, _sumCost, _sections, ...s }) => ({
    ...s,
    sections: _sections.size,
    avgPrice: s.listings ? Math.round((_sumPrice / s.listings) * 100) / 100 : null,
    avgCost: s.listings ? Math.round((_sumCost / s.listings) * 100) / 100 : null,
  }));
  if (docs.length) {
    await db.collection<InventorySnapshot>(COLLECTION).bulkWrite(
      docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })),
      { ordered: false },
    );
    await db.collection(COLLECTION).createIndex({ mapping_id: 1, date: 1 });
  }
  return { events: docs.length, ms: Date.now() - t0 };
}

/** Every event's first and latest snapshot, for "how has its stock moved since we started watching". */
export async function loadStockChange(): Promise<Map<string, { firstDate: string; first: InventorySnapshot; last: InventorySnapshot }>> {
  await dbConnect();
  const rows = await mongoose.connection.db!.collection<InventorySnapshot>(COLLECTION).aggregate([
    { $sort: { date: 1 } },
    { $group: { _id: '$mapping_id', first: { $first: '$$ROOT' }, last: { $last: '$$ROOT' } } },
  ], { allowDiskUse: true }).toArray() as Array<{ _id: string; first: InventorySnapshot; last: InventorySnapshot }>;
  return new Map(rows.map((r) => [r._id, { firstDate: r.first.date, first: r.first, last: r.last }]));
}

/** One event's daily history, oldest first. */
export async function loadEventSnapshots(mappingId: string): Promise<InventorySnapshot[]> {
  await dbConnect();
  return mongoose.connection.db!.collection<InventorySnapshot>(COLLECTION).find({ mapping_id: mappingId }).sort({ date: 1 }).toArray();
}

const TIMER_KEY = '__inventorySnapshotTimer__';

/** Check every hour and take the day's snapshot once; the first check runs shortly after boot. */
export function startInventorySnapshot() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY]) return;
  const run = () => {
    takeInventorySnapshot()
      .then((r) => { if (!r.skipped) console.log(`[inventory-snapshot] ${r.events} events in ${r.ms}ms`); })
      .catch((e) => console.error('[inventory-snapshot] failed:', e?.message ?? e));
  };
  setTimeout(run, 2 * 60_000);
  g[TIMER_KEY] = setInterval(run, 60 * 60_000);
}
