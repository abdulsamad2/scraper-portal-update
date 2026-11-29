import mongoose from 'mongoose';
import { Order } from '@/models/orderModel';
import { ticketTypeOf } from '@/lib/scorecard';
import { EVENUE_GROUPS_COLLECTION, EVENUE_EVENTS_COLLECTION } from '@/lib/evenue';
import type { OrderCheck } from '@/lib/inventoryOutcomes';

/**
 * Recorded once, when an order first arrives, because none of it can be read later: the portal drops a seat row
 * when Ticketmaster stops showing the seats, and SeatScouts forgets a CSV listing once it sells. For each order:
 *   portal: are its seats still listed in our portal, gone, or is the event not in the portal at all
 *   sync:   does SeatScouts still have the listing (our CSV listings only; it drops a sold one within hours)
 *   ticket type, from the portal row or SeatScouts tags
 * Never throws: an order must save without it.
 */

const COLLECTIONS = ['consecutivegroups', EVENUE_GROUPS_COLLECTION, 'tc_consecutivegroups'];
const EVENT_COLLECTIONS = ['events', EVENUE_EVENTS_COLLECTION, 'tc_events'];
const SYNC_API = process.env.SYNC_API_BASE_URL || 'https://app.sync.automatiq.com/sync/api';
// A burst of new orders must stay well under SeatScouts' 100 calls a minute; the rest go unrecorded for sync
const MAX_SYNC_LOOKUPS = 20;

interface NewOrder { order_id: string; custom_inventory_id?: unknown; pos_event_id?: unknown; from_csv?: boolean | null }

async function portalOf(o: NewOrder): Promise<{ portal: OrderCheck['portal']; ticketType: string | null }> {
  const db = mongoose.connection.db!;
  const id = Number(o.custom_inventory_id), event = String(o.pos_event_id ?? '');
  if (!event) return { portal: null, ticketType: null };
  if (id > 0) {
    for (const c of COLLECTIONS) {
      const row = await db.collection(c).findOne({ mapping_id: event, 'inventory.inventoryId': id }, { projection: { 'inventory.tags': 1, 'inventory.splitType': 1 } });
      if (row) {
        const inv = (row.inventory ?? {}) as { tags?: string; splitType?: string };
        return { portal: 'listed', ticketType: ticketTypeOf(inv.tags) ?? (inv.splitType === 'NEVERLEAVEONE' ? 'Standard' : null) };
      }
    }
  }
  const known = await Promise.all(EVENT_COLLECTIONS.map((c) => db.collection(c).countDocuments({ mapping_id: event }, { limit: 1 }).catch(() => 0)));
  return { portal: known.some(Boolean) ? 'gone' : 'no_event', ticketType: null };
}

async function syncOf(id: number, headers: Record<string, string>): Promise<{ sync: OrderCheck['sync']; tags: string | null }> {
  const res = await fetch(`${SYNC_API}/inventories?inventory_id=${id}&include_deleted=true&limit=1`, { headers, cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return { sync: null, tags: null };
  const inv = ((await res.json()) as { data?: Array<{ tags?: string }> }).data?.[0];
  return { sync: inv ? 'had' : 'missing', tags: inv?.tags ?? null };
}

export async function recordOrderChecks(newOrders: NewOrder[]): Promise<void> {
  if (newOrders.length === 0) return;
  try {
    const companyId = process.env.SYNC_COMPANY_ID, token = process.env.SYNC_API_TOKEN;
    const headers = companyId && token ? { 'X-Company-Id': companyId, 'X-Api-Token': token } : null;
    let lookups = 0;
    const ops = [];
    for (const o of newOrders) {
      const id = Number(o.custom_inventory_id);
      const p = await portalOf(o).catch(() => ({ portal: null, ticketType: null }));
      // POS (non-CSV) orders carry no id SeatScouts can be asked by, so only our CSV listings are looked up
      const s = headers && id > 0 && o.from_csv !== false && lookups++ < MAX_SYNC_LOOKUPS ? await syncOf(id, headers).catch(() => ({ sync: null, tags: null })) : { sync: null, tags: null };
      const check: OrderCheck = { at: new Date().toISOString(), portal: p.portal, sync: s.sync, ticketType: p.ticketType ?? ticketTypeOf(s.tags?.replace(/\s+/g, ',')) };
      ops.push({ updateOne: { filter: { order_id: o.order_id, check: { $exists: false } }, update: { $set: { check } } } });
    }
    if (ops.length) await Order.bulkWrite(ops, { ordered: false });
  } catch (error) {
    console.error('[orders] could not record order checks:', error);
  }
}
