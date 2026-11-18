import dbConnect from '@/lib/dbConnect';
import { Event } from '@/models/eventModel';
import { Order } from '@/models/orderModel';
import { ConsecutiveGroup } from '@/models/seatModel';
import type { ScoreEvent, ScoreOrder } from '@/lib/scorecard';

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
  /** When an order was last written by the sync from Automatiq; null if there are none. */
  ordersSyncedAt: number | null;
}

const CACHE_MS = 5 * 60_000;
const cache = globalThis as unknown as { __scorecardData?: ScorecardData };

export async function loadScorecardData(): Promise<ScorecardData> {
  const hit = cache.__scorecardData;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;

  await dbConnect();
  const [events, byEvent, bySection, orders, lastSynced] = await Promise.all([
    Event.find(
      { Skip_Scraping: false, mapping_id: { $exists: true, $ne: null } },
      { mapping_id: 1, Event_Name: 1, Venue: 1, Event_DateTime: 1, eventType: 1, priceIncreasePercentage: 1, createdAt: 1 },
    ).lean(),
    ConsecutiveGroup.aggregate([{ $group: { _id: '$mapping_id', n: { $sum: 1 } } }]).allowDiskUse(true),
    ConsecutiveGroup.aggregate([{ $group: { _id: '$inventory.section', n: { $sum: 1 } } }]).allowDiskUse(true),
    // No customer fields: the scorecard never needs them.
    Order.find({}, {
      _id: 0, pos_event_id: 1, status: 1, total: 1, section: 1, row: 1, quantity: 1, unit_price: 1,
      marketplace: 1, order_date: 1, occurs_at: 1,
    }).lean(),
    Order.findOne({}, { updatedAt: 1, _id: 0 }).sort({ updatedAt: -1 }).lean(),
  ]);

  const syncedAt = (lastSynced as unknown as { updatedAt?: Date } | null)?.updatedAt;
  const toMap = (rows: Array<{ _id: unknown; n: number }>) => new Map(rows.map((r) => [String(r._id ?? ''), r.n]));
  const fresh: ScorecardData = {
    at: Date.now(),
    events: events as unknown as ScoreEvent[],
    listingsByMappingId: toMap(byEvent),
    listingsBySection: toMap(bySection),
    orders: orders as unknown as ScoreOrder[],
    ordersSyncedAt: syncedAt ? new Date(syncedAt).getTime() : null,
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
