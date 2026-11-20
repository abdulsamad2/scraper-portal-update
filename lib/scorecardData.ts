import dbConnect from '@/lib/dbConnect';
import { Event } from '@/models/eventModel';
import { Order } from '@/models/orderModel';
import { ConsecutiveGroup } from '@/models/seatModel';
import { SYNC_API_BASE, tagsText } from '@/lib/orderSync';
import { loadStockChange } from '@/lib/inventorySnapshot';
import { ticketTypeOf, type ScoreEvent, type ScoreOrder, type StockPoint } from '@/lib/scorecard';

/**
 * What the scorecard is computed from: the active events, how many listings
 * each carries, the inventory by section, and every order.
 *
 * Counting listings walks the whole inventory, so the result is kept for a few
 * minutes. Orders and listings do not move fast enough for that to matter.
 */
export interface ScorecardData {
  at: number;
  events: ScoreEvent[];
  listingsByMappingId: Map<string, number>;
  listingsBySection: Map<string, number>;
  orders: ScoreOrder[];
  /** When orders were last read: live from SeatScouts, or the stored copy's last write if that failed. */
  ordersSyncedAt: number | null;
  /** True when this month and last came live from SeatScouts; false when only the stored copy was available. */
  live: boolean;
  /** Events whose scraping is stopped, by mapping_id, with their event date: tells played events from ones stopped early. */
  stopped: Map<string, number | null>;
  /** Our live listings by ticket type ("Standard", …) and by seats offered. */
  listingsByType: Map<string, number>;
  listingsByQty: Map<number, number>;
  /** Seats on offer at the first and latest daily snapshot, by mapping_id. */
  stock: Map<string, { first: StockPoint; last: StockPoint }>;
}

type Base = Omit<ScorecardData, 'live'>;
const CACHE_MS = 5 * 60_000;
const LIVE_MS = 30_000;
const cache = globalThis as unknown as { __scorecardData?: Base; __scorecardLive?: { at: number; from: number; orders: ScoreOrder[] } };

/**
 * Events, listings and the stored orders (kept 5 minutes), with this month and
 * last replaced by orders read live from SeatScouts (kept 30 seconds). Older
 * months come from the stored copy, which the background sweep keeps current.
 */
export async function loadScorecardData(): Promise<ScorecardData> {
  const base = await loadBase();
  const live = await liveOrders().catch((e) => { console.error('[scorecard] live orders failed, using stored copy:', e); return null; });
  if (!live) return { ...base, live: false };
  const at = (o: ScoreOrder) => (o.order_date ? new Date(o.order_date).getTime() : NaN);
  return {
    ...base,
    orders: [...base.orders.filter((o) => !(at(o) >= live.from)), ...live.orders],
    ordersSyncedAt: live.at,
    live: true,
  };
}

/** Every order placed since the 1st of last month (UTC), straight from SeatScouts. */
async function liveOrders() {
  const hit = cache.__scorecardLive;
  if (hit && Date.now() - hit.at < LIVE_MS) return hit;
  const apiToken = process.env.SYNC_API_TOKEN, companyId = process.env.SYNC_COMPANY_ID;
  if (!apiToken || !companyId) return null;

  const d = new Date();
  const from = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
  // A day early, then trimmed to the exact edge below
  const since = new Date(from - 86_400_000).toISOString().slice(0, 10);
  const LIMIT = 500; // the most SeatScouts returns per page, whatever is asked
  const headers = { 'X-Company-Id': companyId, 'X-Api-Token': apiToken, Accept: 'application/json' };
  const page = async (n: number) => {
    const res = await fetch(`${SYNC_API_BASE}/orders?limit=${LIMIT}&page=${n}&order_date_from=${since}`, { headers, cache: 'no-store', signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`SeatScouts answered ${res.status} on page ${n}`);
    return res.json() as Promise<{ count?: number; data?: Record<string, unknown>[] }>;
  };
  const first = await page(1);
  const pages = Math.ceil((first.count ?? 0) / LIMIT);
  const raw = [...(first.data ?? [])];
  for (let n = 2; n <= pages; n += 8) {
    const batch = await Promise.all(Array.from({ length: 8 }, (_, i) => n + i).filter((x) => x <= pages).map(page));
    for (const b of batch) raw.push(...(b.data ?? []));
  }
  // SeatScouts dates have no zone; read them as UTC so month edges match its own counts whatever the server's zone
  const naive = (v: unknown) => new Date(/Z|[+-]\d\d:?\d\d$/.test(String(v)) ? String(v) : `${v}Z`);
  // Same fields the stored copy keeps; no customer details
  const orders: ScoreOrder[] = raw.map((o) => ({
    pos_event_id: o.pos_event_id == null ? null : String(o.pos_event_id),
    status: String(o.status ?? ''),
    total: Number(o.total) || 0,
    section: String(o.section ?? ''),
    row: String(o.row ?? ''),
    quantity: Number(o.quantity) || 0,
    unit_price: Number(o.unit_price) || 0,
    marketplace: String(o.marketplace ?? ''),
    order_date: o.order_date ? naive(o.order_date) : null,
    occurs_at: o.occurs_at ? naive(o.occurs_at) : null,
    tags: tagsText(o.last_seen_inventory_tags),
  })).filter((o) => o.order_date && o.order_date.getTime() >= from);
  return (cache.__scorecardLive = { at: Date.now(), from, orders });
}

async function loadBase(): Promise<Base> {
  const hit = cache.__scorecardData;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;

  await dbConnect();
  const [events, byEvent, bySection, orders, lastSynced, stopped, byTags, byQty, snapshots] = await Promise.all([
    Event.find(
      { Skip_Scraping: false, mapping_id: { $exists: true, $ne: null } },
      { mapping_id: 1, Event_Name: 1, Venue: 1, Event_DateTime: 1, eventType: 1, priceIncreasePercentage: 1, createdAt: 1, scrapingStartedAt: 1 },
    ).lean(),
    // first: the oldest live listing. Stopping an event deletes its listings, so the current run began no later than this
    ConsecutiveGroup.aggregate([{ $group: { _id: '$mapping_id', n: { $sum: 1 }, first: { $min: '$createdAt' } } }]).allowDiskUse(true),
    ConsecutiveGroup.aggregate([{ $group: { _id: '$inventory.section', n: { $sum: 1 } } }]).allowDiskUse(true),
    // No customer fields: the scorecard never needs them.
    Order.find({}, {
      _id: 0, pos_event_id: 1, status: 1, total: 1, section: 1, row: 1, quantity: 1, unit_price: 1,
      marketplace: 1, order_date: 1, occurs_at: 1, inventory_tags: 1,
    }).lean(),
    Order.findOne({}, { updatedAt: 1, _id: 0 }).sort({ updatedAt: -1 }).lean(),
    Event.find({ Skip_Scraping: true, mapping_id: { $exists: true, $ne: null } }, { mapping_id: 1, Event_DateTime: 1, _id: 0 }).lean(),
    ConsecutiveGroup.aggregate([{ $group: { _id: '$inventory.tags', n: { $sum: 1 } } }]).allowDiskUse(true),
    ConsecutiveGroup.aggregate([{ $group: { _id: '$inventory.quantity', n: { $sum: 1 } } }]).allowDiskUse(true),
    // A missing or failed snapshot history only hides the stock column
    loadStockChange().catch((e) => { console.error('[scorecard] stock history unavailable:', e); return new Map(); }),
  ]);
  const listingsByType = new Map<string, number>();
  for (const t of byTags as Array<{ _id: string | null; n: number }>) {
    const k = ticketTypeOf(t._id);
    if (k) listingsByType.set(k, (listingsByType.get(k) ?? 0) + t.n);
  }

  const syncedAt = (lastSynced as unknown as { updatedAt?: Date } | null)?.updatedAt;
  const toMap = (rows: Array<{ _id: unknown; n: number }>) => new Map(rows.map((r) => [String(r._id ?? ''), r.n]));
  const firstListed = new Map((byEvent as Array<{ _id: unknown; first?: Date }>).map((r) => [String(r._id ?? ''), r.first]));
  // shortcut: events activated before scrapingStartedAt existed get max(added, oldest live listing). A markup change also
  // re-creates listings, so this can read later than the real start; exact once the event is next started.
  const withStart = (events as unknown as ScoreEvent[]).map((e) => {
    if (e.scrapingStartedAt) return e;
    const added = e.createdAt ? new Date(e.createdAt).getTime() : 0;
    const first = firstListed.get(String(e.mapping_id))?.getTime() ?? 0;
    return { ...e, scrapingStartedAt: Math.max(added, first) ? new Date(Math.max(added, first)) : null };
  });
  const fresh: Base = {
    at: Date.now(),
    events: withStart,
    listingsByMappingId: toMap(byEvent),
    listingsBySection: toMap(bySection),
    orders: (orders as unknown as Array<ScoreOrder & { inventory_tags?: string }>).map(({ inventory_tags, ...o }) => ({ ...o, tags: inventory_tags ?? '' })),
    ordersSyncedAt: syncedAt ? new Date(syncedAt).getTime() : null,
    stopped: new Map((stopped as unknown as Array<{ mapping_id: unknown; Event_DateTime?: Date }>).map((e) =>
      [String(e.mapping_id), e.Event_DateTime ? new Date(e.Event_DateTime).getTime() : null])),
    listingsByType,
    stock: new Map([...snapshots].map(([m, s]) => [m, { first: { date: s.first.date, seats: s.first.seats }, last: { date: s.last.date, seats: s.last.seats } }])),
    listingsByQty: new Map((byQty as Array<{ _id: number | null; n: number }>).filter((q) => q._id != null).map((q) => [Number(q._id), q.n])),
  };
  cache.__scorecardData = fresh;
  return fresh;
}

/** One event's inventory by section, read on demand for its own page. */
export async function loadEventSections(mappingId: string): Promise<Array<{ section: string; listings: number; seats: number; avgPrice: number; minPrice: number }>> {
  await dbConnect();
  const rows = await ConsecutiveGroup.aggregate([
    { $match: { mapping_id: mappingId } },
    {
      $group: {
        _id: '$inventory.section',
        listings: { $sum: 1 },
        seats: { $sum: '$inventory.quantity' },
        avgPrice: { $avg: '$inventory.listPrice' },
        minPrice: { $min: '$inventory.listPrice' },
      },
    },
  ]);
  return rows.map((r: { _id: unknown; listings: number; seats: number; avgPrice: number; minPrice: number }) => ({
    section: String(r._id ?? '').trim() || '—',
    listings: r.listings,
    seats: r.seats ?? 0,
    avgPrice: r.avgPrice ?? 0,
    minPrice: r.minPrice ?? 0,
  }));
}
