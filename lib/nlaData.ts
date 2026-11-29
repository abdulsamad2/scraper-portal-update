import dbConnect from '@/lib/dbConnect';
import { Order } from '@/models/orderModel';
import type { OrderOrigin } from '@/lib/orderOriginRules';
import { cached } from '@/lib/serverCache';
import { keyTime } from '@/lib/eventIndex';

/** The order fields the NLA views read, for one period and optionally one marketplace. Server only. */
export interface NlaOrder {
  order_id: string; status?: string; reason?: string; total?: number; quantity?: number;
  order_date?: Date; occurs_at?: Date; marketplace?: string; venue?: string;
  event_name?: string; section?: string; row?: string; origin?: OrderOrigin;
  unit_price?: number; pos_event_id?: string; custom_inventory_id?: string; inventory_tags?: string; from_csv?: boolean; check?: import('@/lib/inventoryOutcomes').OrderCheck;
}

/** Kept five minutes and shared by every view of the same window: the counts, the NLA model and the lists. */
export function loadNlaOrders({ from, to, market }: { from: number; to: number; market?: string }): Promise<NlaOrder[]> {
  return cached(`nla-orders:${keyTime(from)}:${keyTime(to)}:${market ?? ''}`, 5 * 60_000, () => readOrders(from, to, market));
}

async function readOrders(from: number, to: number, market?: string): Promise<NlaOrder[]> {
  await dbConnect();
  const when: Record<string, Date> = {};
  if (Number.isFinite(from)) when.$gte = new Date(from);
  if (Number.isFinite(to)) when.$lt = new Date(to);
  return Order.find(
    { ...(Object.keys(when).length ? { order_date: when } : {}), ...(market ? { marketplace: market } : {}) },
    { order_id: 1, status: 1, reason: 1, total: 1, quantity: 1, unit_price: 1, order_date: 1, occurs_at: 1, marketplace: 1, venue: 1, event_name: 1, section: 1, row: 1, pos_event_id: 1, custom_inventory_id: 1, inventory_tags: 1, from_csv: 1, origin: 1, check: 1, _id: 0 }
  ).lean().exec() as unknown as Promise<NlaOrder[]>;
}

/**
 * When orders began to be linked to the listing they sold from: the date of the earliest order that has a link.
 * Orders before it have no listing data and never will, so every view that counts linked orders says so. Null
 * when no order is linked yet.
 */
export function linkingSince(): Promise<Date | null> {
  return cached('linking-since', 10 * 60_000, async () => {
    await dbConnect();
    const first = await Order.findOne({ 'origin.found': true }, { order_date: 1, _id: 0 }).sort({ order_date: 1 }).lean() as { order_date?: Date } | null;
    return first?.order_date ? new Date(first.order_date) : null;
  });
}

export const MARKET_NAMES: Record<string, string> = {
  viagogo: 'StubHub / Viagogo', seatgeek: 'SeatGeek', gametime: 'Gametime', vividseats: 'Vivid Seats',
  go_tickets: 'GoTickets', tickpick: 'TickPick', automatiq_b2b: 'Automatiq B2B', ticket_network_spec: 'TicketNetwork', ticket_evo: 'Ticket Evolution',
};
export const marketLabel = (k: string) => MARKET_NAMES[k] ?? k;
