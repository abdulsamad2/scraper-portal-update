/* eslint-disable @typescript-eslint/no-explicit-any */
import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { Order } from '@/models/orderModel';
import { originsFor } from '@/lib/orderOrigin';
import { recordOrderChecks } from '@/lib/orderCheck';

/**
 * ── Order sync from Automatiq ────────────────────────────────────────────────
 *
 * The Orders page pulls the latest 50 orders every few seconds while it is
 * open. When nobody has it open, nothing is pulled, and once more than 50
 * orders have come in since the last visit the older ones are never fetched:
 * whole days of sales went missing from the portal that way.
 *
 * The sweep below closes that gap. Every SWEEP_EVERY_MIN minutes, on the server
 * and with no page open, it walks every page of orders from Automatiq and
 * writes them with the same rules the Orders page uses.
 */

export const SYNC_API_BASE = process.env.SYNC_API_BASE_URL || 'https://app.sync.automatiq.com/sync/api';

/**
 * A timestamp as Automatiq sends it. Its times carry no zone ("2026-11-23T20:38:28") and are UTC.
 * `new Date()` reads such a string in the machine's own zone, so a portal started on a laptop in
 * another zone re-saved every order hours off, moving orders across day and month edges until the
 * server's next sweep moved them back. Read as UTC, the stored copy matches Automatiq wherever it runs.
 */
export function apiDate(v: unknown): Date {
  const s = String(v ?? '').trim();
  return new Date(/Z$|[+-]\d\d:?\d\d$/.test(s) || !/\d\d:\d\d/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
}
const CONFIRMED_STATUSES = new Set(['confirmed', 'confirmed_delay', 'delivery_problem']);
const NEEDS_ACTION_STATUSES = new Set(['invoiced', 'pending', 'problem']);

/**
 * The write for one batch of orders from the API: insert new ones, update the
 * rest, stamp confirmedAt the first time an order is confirmed, and mark an
 * order acknowledged once it has been handled elsewhere.
 */
/** ['RESALE','FAN'] or "RESALE,FAN" → "RESALE,FAN". A list stored as-is fails the cast and the whole order is skipped. */
export const tagsText = (v: unknown) => (Array.isArray(v) ? v.join(',') : v == null ? '' : String(v));

export async function upsertApiOrders(apiOrders: any[]): Promise<{ incomingOrderIds: string[]; newOrderIds: string[] }> {
  const incomingOrderIds: string[] = apiOrders.map((o) => o.order_id);
  if (incomingOrderIds.length === 0) return { incomingOrderIds, newOrderIds: [] };

  const existing = await Order.find({ order_id: { $in: incomingOrderIds } }, { order_id: 1, status: 1, confirmedAt: 1 }).lean();
  const existingMap = new Map<string, { status: string; confirmedAt?: Date }>();
  for (const e of existing as any[]) existingMap.set(e.order_id, { status: e.status, confirmedAt: e.confirmedAt });

  const ops = apiOrders.map((o) => {
    const incomingStatus = o.status || 'pending';
    const before = existingMap.get(o.order_id);
    const shouldSetConfirmedAt =
      CONFIRMED_STATUSES.has(incomingStatus) &&
      (!before || (!before.confirmedAt && !CONFIRMED_STATUSES.has(before.status)));

    const $set: Record<string, any> = {
      sync_id: o.id || null,
      external_id: o.external_id || '',
      event_name: o.event_name || '',
      venue: o.venue || o.venue_name || '',
      city: o.city || '',
      state: o.state || '',
      country: o.country || '',
      occurs_at: o.occurs_at ? apiDate(o.occurs_at) : null,
      section: o.section || '',
      row: o.row || '',
      // Only update seat data if API provides non-null values;
      // otherwise we'd overwrite seats fetched from /transfers
      ...(o.low_seat != null ? { low_seat: o.low_seat } : {}),
      ...(o.high_seat != null ? { high_seat: o.high_seat } : {}),
      quantity: o.quantity ?? 0,
      status: incomingStatus,
      delivery: o.delivery || '',
      marketplace: o.marketplace || '',
      total: parseFloat(o.total) || 0,
      unit_price: parseFloat(o.unit_price) || 0,
      order_date: o.order_date ? apiDate(o.order_date) : null,
      transfer_count: o.transfer_count ?? 0,
      pos_event_id: o.pos_event_id || '',
      pos_inventory_id: o.pos_inventory_id || '',
      custom_inventory_id: o.custom_inventory_id != null ? String(o.custom_inventory_id) : '',
      markup_type: o.markup_type || '',
      markup_amount: o.markup_amount != null ? Number(o.markup_amount) : null,
      sync_updated_at: o.updated_at ? apiDate(o.updated_at) : null,
      pos_invoice_id: o.pos_invoice_id || '',
      from_csv: o.from_csv ?? false,
      last_seen_internal_notes: o.last_seen_internal_notes || '',
      public_notes: o.public_notes || '',
      reason: o.error_reason || o.reason || '',
      in_hand_date: o.in_hand_date ? apiDate(o.in_hand_date) : null,
      // Automatiq names it last_seen_inventory_tags, and sends it as text or as a list
      inventory_tags: tagsText(o.last_seen_inventory_tags ?? o.inventory_tags),
      customer_name: o.customer_name || '',
      customer_email: o.customer_email || '',
      customer_phone: o.customer_phone || '',
      transfer_to_email: o.transfer_to_email || '',
    };
    if (shouldSetConfirmedAt) $set.confirmedAt = new Date();

    // Handled elsewhere (no longer waiting on us): acknowledge, so the bell stops
    const isHandled = !NEEDS_ACTION_STATUSES.has(incomingStatus);
    if (isHandled) {
      $set.acknowledged = true;
      if (!before) $set.acknowledgedAt = new Date();
    }

    return {
      updateOne: {
        filter: { order_id: o.order_id },
        update: { $set, ...(!isHandled ? { $setOnInsert: { acknowledged: false } } : {}) },
        upsert: true,
      },
    };
  });

  await Order.bulkWrite(ops, { ordered: false });
  const newOrderIds = incomingOrderIds.filter((id) => !existingMap.has(id));
  const arrived = apiOrders.filter((o) => !existingMap.has(o.order_id));
  await saveOrigins(arrived);
  await recordOrderChecks(arrived);
  return { incomingOrderIds, newOrderIds };
}

/**
 * Where each new order's listing came from: drop, price cut, or a listing unchanged for days. Worked
 * out once, when the order is first seen, because the listing row is gone soon after a sale and the
 * listing log only keeps replaced versions three days. Never throws: an order must save without it.
 */
async function saveOrigins(newOrders: any[]) {
  if (newOrders.length === 0) return;
  try {
    const origins = await originsFor(newOrders.map((o) => ({
      order_id: o.order_id,
      custom_inventory_id: o.custom_inventory_id != null ? String(o.custom_inventory_id) : null,
      order_date: o.order_date ? apiDate(o.order_date) : null,
      pos_event_id: o.pos_event_id || null,
      section: o.section || null,
      quantity: o.quantity ?? null,
    })));
    const ops = [...origins].map(([order_id, origin]) => ({ updateOne: { filter: { order_id, origin: { $exists: false } }, update: { $set: { origin } } } }));
    if (ops.length) await Order.bulkWrite(ops, { ordered: false });
  } catch (error) {
    console.error('[orders] could not work out order origins:', error);
  }
}

/* ─────────────────────────── the background sweep ───────────────────────── */

export const SWEEP_EVERY_MIN = Number(process.env.ORDER_SWEEP_EVERY_MIN ?? 10);
/**
 * Orders younger than this are left to the Orders page, which pulls them every
 * few seconds while open and, on seeing an order for the first time, opens its
 * Ticketmaster page. If the sweep stored it first, the page would no longer see
 * it as new.
 */
export const SWEEP_SKIP_NEWER_MIN = 10;
const PAGE_SIZE = 200;
const LEASE_ID = 'order-sweep';

/**
 * One server process at a time: every PM2 worker starts the timer, and only the
 * one holding the lease runs. The lease outlives a crashed holder by at most
 * its length.
 */
async function takeLease(minutes: number): Promise<boolean> {
  const leases = mongoose.connection.db!.collection<{ _id: string; until: Date; holder: string }>('job_leases');
  const now = new Date();
  try {
    const r = await leases.findOneAndUpdate(
      { _id: LEASE_ID, until: { $lt: now } },
      { $set: { until: new Date(now.getTime() + minutes * 60_000), holder: `${process.pid}` } },
      { upsert: true, returnDocument: 'after' },
    );
    return !!r;
  } catch (e: any) {
    // Duplicate key: the lease exists and is still held by someone else
    if (e?.code === 11000) return false;
    throw e;
  }
}

export interface SweepResult { skipped?: string; pages: number; seen: number; written: number; added: number; ms: number }

/** Walk every page of orders and store them. Safe to call at any time; does nothing without credentials. */
export async function sweepOrders(): Promise<SweepResult> {
  const t0 = Date.now();
  const apiToken = process.env.SYNC_API_TOKEN;
  const companyId = process.env.SYNC_COMPANY_ID;
  if (!apiToken || !companyId) return { skipped: 'SYNC_API_TOKEN / SYNC_COMPANY_ID not set', pages: 0, seen: 0, written: 0, added: 0, ms: 0 };

  await dbConnect();
  if (!(await takeLease(SWEEP_EVERY_MIN))) return { skipped: 'another process is sweeping', pages: 0, seen: 0, written: 0, added: 0, ms: 0 };

  const headers = { 'X-Company-Id': companyId, 'X-Api-Token': apiToken, Accept: 'application/json' };
  const cutoff = Date.now() - SWEEP_SKIP_NEWER_MIN * 60_000;
  let page = 1, pages = 1, seen = 0, written = 0, added = 0;
  while (page <= pages) {
    const res = await fetch(`${SYNC_API_BASE}/orders?limit=${PAGE_SIZE}&page=${page}`, {
      headers, cache: 'no-store', signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Automatiq answered ${res.status} on page ${page}`);
    const data = await res.json();
    const batch: any[] = data.data || [];
    if (batch.length === 0) break;
    if (page === 1 && data.count) pages = Math.ceil(data.count / PAGE_SIZE);
    seen += batch.length;

    const settled = batch.filter((o) => !o.order_date || apiDate(o.order_date).getTime() < cutoff);
    if (settled.length > 0) {
      const r = await upsertApiOrders(settled);
      written += settled.length;
      added += r.newOrderIds.length;
    }
    page++;
    if (page <= pages) await new Promise((r) => setTimeout(r, 300)); // gentle on the API
  }
  return { pages: page - 1, seen, written, added, ms: Date.now() - t0 };
}

const TIMER_KEY = '__orderSweepTimer__';

/** Start the sweep on this server process: shortly after boot, then every SWEEP_EVERY_MIN minutes. */
export function startOrderSweep() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || SWEEP_EVERY_MIN <= 0) return;
  const run = () => {
    sweepOrders()
      .then((r) => {
        if (r.skipped) {
          if (!r.skipped.startsWith('another')) console.log(`[order-sweep] skipped: ${r.skipped}`);
          return;
        }
        console.log(`[order-sweep] ${r.seen} orders on ${r.pages} page(s), ${r.written} written, ${r.added} were missing, ${r.ms}ms`);
      })
      .catch((e) => console.error('[order-sweep] failed:', e?.message ?? e));
  };
  setTimeout(run, 60_000); // let the server finish starting first
  g[TIMER_KEY] = setInterval(run, SWEEP_EVERY_MIN * 60_000);
}
