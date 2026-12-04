import { NextRequest, NextResponse } from 'next/server';
import dbConnect from '@/lib/dbConnect';
import { Order } from '@/models/orderModel';
import { requireApiKey } from '@/lib/apiKey';
import { accountsForEvent, type EventAccount } from '@/lib/eventAccounts';

/* eslint-disable @typescript-eslint/no-explicit-any */

export const dynamic = 'force-dynamic';

/**
 * GET /api/extension/orders?ids=<Automatiq order id>[,<id>…]   (x-api-key: EXTENSION_API_KEY)
 *
 * What the portal knows about orders that Automatiq does not say, for the TabSolo browser's Orders
 * page and side panel: the Ticketmaster page of the event (the same link the Orders page here opens),
 * issue flags, the customer and seats the portal has already looked up, and the accounts that bought
 * tickets to the event, so the browser can open the event signed in as one of them.
 * Reads the portal's own database only: no call to Automatiq, nothing written.
 */
const FIELDS = {
  _id: 0, sync_id: 1, order_id: 1, status: 1, event_name: 1, occurs_at: 1, ticketmasterUrl: 1,
  acknowledged: 1, hasIssue: 1, issueNote: 1,
  customer_name: 1, customer_email: 1, customer_phone: 1, transfer_to_email: 1,
  low_seat: 1, high_seat: 1, in_hand_date: 1, public_notes: 1, last_seen_internal_notes: 1, inventory_tags: 1, reason: 1,
};
const MAX_IDS = 100; // one page of Automatiq's order list

export async function GET(req: NextRequest) {
  // Customer details leave the portal here, so unlike the other key routes this one stays shut when no key is set.
  if (!(process.env.EXTENSION_API_KEY || '').trim()) {
    return NextResponse.json({ ok: false, error: 'EXTENSION_API_KEY is not set on the portal.' }, { status: 503 });
  }
  const denied = requireApiKey(req);
  if (denied) return denied;

  const ids = [...new Set((req.nextUrl.searchParams.get('ids') ?? '').split(',').map(Number))]
    .filter((id) => Number.isInteger(id) && id > 0).slice(0, MAX_IDS);
  if (ids.length === 0) return NextResponse.json({ ok: false, error: 'ids: Automatiq order ids, comma-separated' }, { status: 400 });

  try {
    await dbConnect();
    const orders = await Order.find({ sync_id: { $in: ids } }, FIELDS).lean() as any[];
    // Accounts are looked up once per event and day: a page of orders is mostly a handful of events.
    // A failed lookup leaves that order without accounts; it must not hide the order itself.
    const lookups = new Map<string, Promise<EventAccount[]>>();
    await Promise.all(orders.map(async (order) => {
      if (!order.event_name) return;
      const key = `${order.event_name}|${order.occurs_at ? new Date(order.occurs_at).toISOString().slice(0, 10) : ''}`;
      if (!lookups.has(key)) lookups.set(key, accountsForEvent(order.event_name, order.occurs_at).catch(() => []));
      order.accounts = await lookups.get(key);
    }));
    return NextResponse.json({ ok: true, orders });
  } catch (error) {
    console.error('Extension orders error:', error);
    return NextResponse.json({ ok: false, error: (error as Error).message }, { status: 500 });
  }
}
