import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { factsAt, type GoFacts, type GoHistory } from '@/lib/goRule';
import { hasGoNote } from '@/lib/csvNotes';
import { Event } from '@/models/eventModel';
import { Order } from '@/models/orderModel';
import { Purchase } from '@/models/purchaseModel';
import { matchCosts, type CostPurchase } from '@/lib/orderCost';
import { ConsecutiveGroup } from '@/models/seatModel';
import { SYNC_API_BASE, tagsText } from '@/lib/orderSync';
import { loadStockChange } from '@/lib/inventorySnapshot';
import type { ListingStatus } from '@/lib/listingStatus';
import { loadListingStatus } from '@/lib/listingStatusData';
import { ticketTypeOf, GO_MARKET, type ScoreEvent, type ScoreOrder, type StockPoint, eastern, easternMidnight } from '@/lib/scorecard';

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
  /** Where our listings are live, from Automatiq's latest daily read; null before the first one. */
  listingStatus: ListingStatus | null;
  /** What we paid for tickets, as Automatiq records it: the cost side of profit. */
  purchases: CostPurchase[];
  /** The newest purchase on record; orders after it cannot have a cost yet. */
  purchasesTo: number | null;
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
  // The cost of each order, from the purchases: matched after the live orders are in, so this month has them too
  const priced = (orders: ScoreOrder[]) => { const costs = matchCosts(orders, base.purchases); return orders.map((o, i) => (costs[i] == null ? o : { ...o, cost: costs[i] })); };
  if (!live) return { ...base, orders: priced(base.orders), live: false };
  const at = (o: ScoreOrder) => (o.order_date ? new Date(o.order_date).getTime() : NaN);
  return {
    ...base,
    orders: priced([...base.orders.filter((o) => !(at(o) >= live.from)), ...live.orders]),
    ordersSyncedAt: live.at,
    live: true,
  };
}

/** Every order placed since the 1st of last month (US Eastern), straight from Automatiq. */
async function liveOrders() {
  const hit = cache.__scorecardLive;
  if (hit && Date.now() - hit.at < LIVE_MS) return hit;
  const apiToken = process.env.SYNC_API_TOKEN, companyId = process.env.SYNC_COMPANY_ID;
  if (!apiToken || !companyId) return null;

  // The 1st of last month, midnight Eastern: the business's month
  const e = eastern(Date.now());
  const from = easternMidnight(e.y, e.m - 1);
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
    event_name: String(o.event_name ?? ''),
    venue: String(o.venue ?? ''),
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
  const [events, byEvent, bySection, orders, lastSynced, stopped, byTags, byQty, snapshots, listingStatus, purchases] = await Promise.all([
    Event.find(
      { Skip_Scraping: false, mapping_id: { $exists: true, $ne: null } },
      { mapping_id: 1, Event_Name: 1, Venue: 1, Event_DateTime: 1, eventType: 1, priceIncreasePercentage: 1, standardMarkupAdjustment: 1, resaleMarkupAdjustment: 1, brokerMarkupAdjustment: 1, createdAt: 1, scrapingStartedAt: 1 },
    ).lean(),
    // first: the oldest live listing. Stopping an event deletes its listings, so the current run began no later than this
    ConsecutiveGroup.aggregate([{ $group: { _id: '$mapping_id', n: { $sum: 1 }, first: { $min: '$createdAt' } } }]).allowDiskUse(true),
    ConsecutiveGroup.aggregate([{ $group: { _id: '$inventory.section', n: { $sum: 1 } } }]).allowDiskUse(true),
    // No customer fields: the scorecard never needs them.
    Order.find({}, {
      _id: 0, pos_event_id: 1, event_name: 1, venue: 1, status: 1, total: 1, section: 1, row: 1, quantity: 1, unit_price: 1,
      marketplace: 1, order_date: 1, occurs_at: 1, inventory_tags: 1,
    }).lean(),
    Order.findOne({}, { updatedAt: 1, _id: 0 }).sort({ updatedAt: -1 }).lean(),
    Event.find({ Skip_Scraping: true, mapping_id: { $exists: true, $ne: null } }, { mapping_id: 1, Event_DateTime: 1, _id: 0 }).lean(),
    ConsecutiveGroup.aggregate([{ $group: { _id: '$inventory.tags', n: { $sum: 1 } } }]).allowDiskUse(true),
    ConsecutiveGroup.aggregate([{ $group: { _id: '$inventory.quantity', n: { $sum: 1 } } }]).allowDiskUse(true),
    // A missing or failed snapshot history only hides the stock column
    loadStockChange().catch((e) => { console.error('[scorecard] stock history unavailable:', e); return new Map(); }),
    // Missing or failed: the "Where it is listed" section says so and the rest of the page is unaffected
    loadListingStatus().catch((e) => { console.error('[scorecard] listing status unavailable:', e); return null; }),
    // No account names or card details: only what ties a purchase to an order, and what it cost
    Purchase.find({ amount: { $gt: 0 } }, { _id: 0, eventNameNorm: 1, eventDay: 1, section: 1, row: 1, quantity: 1, amount: 1, purchaseDate: 1 }).lean() as unknown as Promise<CostPurchase[]>,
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
    listingStatus,
    purchases,
    purchasesTo: purchases.reduce<number | null>((m, p) => { const t = p.purchaseDate ? new Date(p.purchaseDate).getTime() : NaN; return Number.isFinite(t) && (m == null || t > m) ? t : m; }, null),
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

/** goHeld: the event went out with GO_NOTE (kept off GoTickets); undefined for exports saved before this was recorded. */
export interface ExportCounts { at: number | null; byEvent: Map<string, { rows: number; seats: number; goHeld?: boolean }> }
export interface GoFactsData { at: number; facts: GoFacts[]; history: GoHistory[]; lastExport: ExportCounts }
/** How far back the GoTickets past-sales check replays. */
export const GO_BACKTEST_DAYS = 90;
const GO_CACHE_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
const goCache = globalThis as unknown as { __goFacts?: GoFactsData };

/** What each event had in the last scheduled export, after every filter: written at the end of each build. Never throws. */
export async function saveExportCounts(rows: Array<{ event_id: string; quantity: number; internal_notes?: string }>): Promise<void> {
  try {
    // [rows, seats, went out with GO_NOTE]. Notes are per event, so any row tells.
    const by = new Map<string, [number, number, number]>();
    for (const r of rows) {
      const t = by.get(r.event_id) ?? [0, 0, hasGoNote(r.internal_notes) ? 1 : 0];
      t[0]++; t[1] += r.quantity || 0; by.set(r.event_id, t);
    }
    await dbConnect();
    await mongoose.connection.db!.collection('csv_export_counts').replaceOne(
      { _id: 'latest' as unknown as never },
      { at: new Date(), events: [...by].map(([id, [n, seats, go]]) => [id, n, seats, go]) },
      { upsert: true },
    );
  } catch (e) { console.error('[CSV] could not save export counts:', e); }
}

export async function loadExportCounts(): Promise<ExportCounts> {
  await dbConnect();
  const doc = await mongoose.connection.db!.collection('csv_export_counts').findOne({ _id: 'latest' as unknown as never }) as { at?: Date; events?: Array<[string, number, number, number?]> } | null;
  return {
    at: doc?.at ? new Date(doc.at).getTime() : null,
    byEvent: new Map((doc?.events ?? []).map(([id, rows, seats, go]) => [String(id), { rows, seats, goHeld: go === undefined ? undefined : go === 1 }])),
  };
}

/**
 * Scorecard facts per active event for the -gotick rule (lib/goRule.ts), and the
 * last export's counts. Kept 10 minutes for the pages that preview the rule; a CSV run always reads them fresh.
 * Orders are the stored copy the order sync keeps current; activation as on the scorecard.
 */
export async function loadGoFacts(opts: { fresh?: boolean } = {}): Promise<GoFactsData> {
  const hit = goCache.__goFacts;
  // The export passes fresh: it decides what goes on sale, so it never works from remembered facts
  if (!opts.fresh && hit && Date.now() - hit.at < GO_CACHE_MS) return hit;
  await dbConnect();
  const events = await Event.find({ Skip_Scraping: false, mapping_id: { $exists: true, $ne: null } },
    { mapping_id: 1, Event_Name: 1, eventType: 1, Event_DateTime: 1, createdAt: 1, scrapingStartedAt: 1, _id: 0 }).lean() as unknown as
    Array<{ mapping_id: string; Event_Name?: string; eventType?: string; Event_DateTime?: Date; createdAt?: Date; scrapingStartedAt?: Date | null }>;
  const ids = events.map((e) => String(e.mapping_id));
  const [orders, lastExport, snapshots] = await Promise.all([
    Order.find({ pos_event_id: { $in: ids }, status: { $nin: ['rejected'] } }, { pos_event_id: 1, marketplace: 1, order_date: 1, total: 1, _id: 0 }).lean() as unknown as
      Promise<Array<{ pos_event_id: string; marketplace?: string; order_date?: Date; total?: number }>>,
    loadExportCounts(),
    // Daily Ticketmaster seat counts, as far back as the past-sales check looks
    mongoose.connection.db!.collection('inventory_snapshots').find(
      { mapping_id: { $in: ids }, date: { $gte: new Date(Date.now() - (GO_BACKTEST_DAYS + 3) * DAY_MS).toISOString().slice(0, 10) } },
      { projection: { mapping_id: 1, date: 1, seats: 1, _id: 0 } },
    ).toArray() as unknown as Promise<Array<{ mapping_id: string; date: string; seats: number }>>,
  ]);
  const byEvent = new Map<string, GoHistory['sales']>();
  for (const o of orders) {
    const at = o.order_date ? new Date(o.order_date).getTime() : NaN;
    if (!Number.isFinite(at)) continue;
    const k = String(o.pos_event_id);
    (byEvent.get(k) ?? byEvent.set(k, []).get(k)!).push({ go: o.marketplace === GO_MARKET, at, total: o.total ?? 0 });
  }
  const stockBy = new Map<string, Record<string, number>>();
  for (const s of snapshots) (stockBy.get(String(s.mapping_id)) ?? stockBy.set(String(s.mapping_id), {}).get(String(s.mapping_id))!)[s.date] = s.seats;
  const now = Date.now();
  const history: GoHistory[] = events.map((e) => {
    const id = String(e.mapping_id);
    // As on the scorecard. Not the oldest listing row: rows are rebuilt on every
    // restart or markup change, which reset "days active" and "sales since activated".
    const started = e.scrapingStartedAt ?? e.createdAt;
    const start = started ? new Date(started).getTime() : null;
    const h: GoHistory = {
      fact: {
        id, name: e.Event_Name ?? '', category: e.eventType || 'Other', seats: lastExport.byEvent.get(id)?.seats ?? 0,
        daysActive: null, daysOut: null, daysSinceGoSale: null, daysSinceSale: null, goSales: 0, sales: 0, sales14d: 0, stockDrop1d: null, stockDrop2d: null,
      },
      start,
      eventAt: e.Event_DateTime ? new Date(e.Event_DateTime).getTime() : null,
      sales: byEvent.get(id) ?? [],
      stock: stockBy.get(id) ?? {},
    };
    h.fact = factsAt(h, now); // the same arithmetic the past-sales check replays
    return h;
  });
  const fresh: GoFactsData = { at: Date.now(), facts: history.map((h) => h.fact), history, lastExport };
  goCache.__goFacts = fresh;
  return fresh;
}
