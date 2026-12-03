import mongoose from 'mongoose';
import { ListingVersion } from '@/models/listingVersionModel';
import { DropJoin } from '@/models/dropJoinModel';
import { blockKey, classifyOrigin, pctChange, pulledBeforeSale, type OrderOrigin } from '@/lib/orderOriginRules';
import { ticketTypeOf } from '@/lib/scorecard';
import { EVENUE_GROUPS_COLLECTION } from '@/lib/evenue';
import { queueSyncChecks } from '@/lib/syncSpeed';

/** Up to n items picked at random. */
function sample<T>(items: T[], n: number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

// The three inventory collections a listing can live in (as in actions/csvActions.tsx)
export const INVENTORY_COLLECTIONS = ['consecutivegroups', EVENUE_GROUPS_COLLECTION, 'tc_consecutivegroups'];

/**
 * The shipped-listing log and the order origins read from it.
 *
 * recordListingVersions runs after each CSV build: new versions (rows created since the last
 * build) are added, and once a day every shipped listing is touched so live ones never age out.
 * originsFor runs when an order is first seen: by then its listing row is usually gone, but the
 * version it sold on is here, with the versions of the same seats before it and any drop it came from.
 */

const DAY = 86_400_000;
const META = 'listing_version_meta';
const CHUNK = 2000;
let running = false;

export interface ShippedRow { inventory_id: number; event_id: string; section: string; row: string; seats: string; quantity: number; list_price: number; tags?: string; listed_at?: number | null }

/** Fire and forget: the daily full pass writes every shipped listing and must not hold up the upload. */
export function recordListingVersions(rows: ShippedRow[]): void {
  if (running || rows.length === 0) return;
  running = true;
  void logVersions(rows)
    .catch((error) => console.error('[CSV] Listing version log failed, export unaffected:', error))
    .finally(() => { running = false; });
}

// Last build's shipped inventory ids, to see which listings this build stopped shipping. Lost on restart: the
// first build after one finds no removals.
let lastShipped: Set<number> | null = null;
/** Listings followed onto the marketplaces per build, each way (lib/syncSpeed). */
const SAMPLE_PER_BUILD = Number(process.env.SYNC_CHECK_SAMPLE ?? 6);

async function logVersions(rows: ShippedRow[]) {
  const t0 = Date.now();
  const meta = mongoose.connection.db!.collection<{ _id: string; lastBuildAt?: number; fullAt?: number }>(META);
  const state = await meta.findOne({ _id: 'state' });
  // Without the last build's shipped set (a restart) nothing tells new from old, so the whole book is logged once
  const full = !state?.fullAt || t0 - state.fullAt > DAY || !lastShipped;
  // 15 minutes of overlap: a row written while the last build was reading may have been missed
  const since = full ? -Infinity : (state!.lastBuildAt ?? 0) - 15 * 60_000;
  // A row created since the last build, or one the last build did not ship. The second matters most: a held drop's
  // row is created when the drop is seen and ships 45 minutes later, so by its creation time alone it looks old.
  const pick = full ? rows : rows.filter((r) => (r.listed_at ?? 0) > since || !lastShipped!.has(r.inventory_id));
  const loggedAt = new Date();
  const fresh: number[] = [];
  for (let i = 0; i < pick.length; i += CHUNK) {
    const chunk = pick.slice(i, i + CHUNK).filter((r) => r.inventory_id);
    const res = await ListingVersion.bulkWrite(chunk.map((r) => ({
      updateOne: {
        filter: { inventoryId: r.inventory_id },
        update: {
          $set: { loggedAt },
          $setOnInsert: {
            blockKey: blockKey(r.event_id, r.section, r.row, r.seats), mapping_id: r.event_id,
            price: r.list_price, quantity: r.quantity, tags: r.tags ?? '', listedAt: r.listed_at ? new Date(r.listed_at) : null,
            shippedAt: loggedAt, removedAt: null,
          },
        },
        upsert: true,
      },
    })), { ordered: false });
    for (const idx of Object.keys(res.upsertedIds ?? {})) fresh.push(chunk[Number(idx)].inventory_id);
  }

  // Which listings this build stopped (or started again) shipping. The upload replaces the whole book, so a listing
  // missing from it is taken off every marketplace. A sold listing leaves too; the order origin and the speed
  // checks tell those apart (lib/orderOrigin originsFor, lib/syncSpeed).
  const shipped = new Set(rows.map((r) => r.inventory_id).filter(Boolean));
  let removed: number[] = [];
  if (lastShipped) {
    removed = [...lastShipped].filter((id) => !shipped.has(id));
    const back = [...shipped].filter((id) => !lastShipped!.has(id));
    for (let i = 0; i < removed.length; i += 5000) await ListingVersion.updateMany({ inventoryId: { $in: removed.slice(i, i + 5000) }, removedAt: null }, { $set: { removedAt: loggedAt } });
    for (let i = 0; i < back.length; i += 5000) await ListingVersion.updateMany({ inventoryId: { $in: back.slice(i, i + 5000) }, removedAt: { $ne: null } }, { $set: { removedAt: null } });
  }
  lastShipped = shipped;
  // A first full pass seeds the log; its inserts are not new listings, so nothing is sampled from it
  await queueSyncChecks(full && !state?.fullAt ? [] : sample(fresh, SAMPLE_PER_BUILD), sample(removed, SAMPLE_PER_BUILD), loggedAt);
  await meta.updateOne({ _id: 'state' }, { $set: { lastBuildAt: t0, ...(full ? { fullAt: t0 } : {}) } }, { upsert: true });
  console.log(`[CSV] Listing versions: ${pick.length} logged (${full ? 'daily full pass' : 'new since last build'}), ${fresh.length} new, ${removed.length} no longer shipped, in ${Date.now() - t0}ms`);
}

interface OrderRef { order_id: string; custom_inventory_id?: string | null; order_date?: Date | string | null; pos_event_id?: string | null; section?: string | null; quantity?: number | null }

/**
 * Listings still on sale in the order's section with at least its quantity: the seats a buyer could be moved to
 * if theirs are gone. Read when the order arrives, minutes after the sale, so it is close to the depth at the sale.
 */
async function depthFor(o: OrderRef): Promise<number | null> {
  if (!o.pos_event_id || !o.section) return null;
  const db = mongoose.connection.db!;
  const q = { mapping_id: String(o.pos_event_id), section: String(o.section), 'inventory.quantity': { $gte: Number(o.quantity) || 1 } };
  const counts = await Promise.all(INVENTORY_COLLECTIONS.map((c) => db.collection(c).countDocuments(q).catch(() => 0)));
  return counts.reduce((a, b) => a + b, 0);
}

/** The origin of each order, by order_id. Orders whose version is not in the log get source 'unknown'. */
export async function originsFor(orders: OrderRef[]): Promise<Map<string, OrderOrigin>> {
  const out = new Map<string, OrderOrigin>();
  if (orders.length === 0) return out;
  const computedAt = new Date().toISOString();
  const ids = [...new Set(orders.map((o) => Number(o.custom_inventory_id)).filter((n) => n > 0))];

  const versions = ids.length ? await ListingVersion.find({ inventoryId: { $in: ids } }).lean() as unknown as Array<{ inventoryId: number; blockKey: string; price?: number; tags?: string; listedAt?: Date | null; shippedAt?: Date | null; removedAt?: Date | null }> : [];
  const depths = new Map(await Promise.all(orders.map(async (o) => [o.order_id, await depthFor(o).catch(() => null)] as const)));
  const byId = new Map(versions.map((v) => [v.inventoryId, v]));
  const keys = [...new Set(versions.map((v) => v.blockKey))];
  const oldest = Math.min(...orders.map((o) => new Date(o.order_date ?? Date.now()).getTime()));

  const [history, drops] = await Promise.all([
    keys.length ? ListingVersion.find({ blockKey: { $in: keys }, listedAt: { $gte: new Date(oldest - 2 * DAY) } }, { inventoryId: 1, blockKey: 1, price: 1, quantity: 1, listedAt: 1, shippedAt: 1, removedAt: 1 }).sort({ listedAt: 1 }).lean() : [],
    DropJoin.find({ $or: [{ inventoryId: { $in: ids } }, ...(keys.length ? [{ blockKey: { $in: keys }, heldAt: { $gte: new Date(oldest - 2 * DAY) } }] : [])] }).lean(),
  ]) as unknown as [
    Array<{ inventoryId: number; blockKey: string; price?: number; quantity?: number; listedAt?: Date; shippedAt?: Date | null; removedAt?: Date | null }>,
    Array<{ inventoryId: number; blockKey?: string; reason?: string; cutPct?: number | null; detectedAt?: Date | null; heldAt: Date; joinedAt?: Date | null }>,
  ];

  for (const o of orders) {
    const at = new Date(o.order_date ?? Date.now()).getTime();
    const v = byId.get(Number(o.custom_inventory_id));
    if (!v) {
      out.set(o.order_id, { source: 'unknown', found: false, depth: depths.get(o.order_id) ?? null, computedAt });
      continue;
    }
    const listedAt = v.listedAt ? new Date(v.listedAt).getTime() : null;
    const before = history.filter((h) => h.blockKey === v.blockKey && h.listedAt && listedAt != null && new Date(h.listedAt).getTime() < listedAt);
    const prev = before.at(-1);
    const versions24h = history.filter((h) => h.blockKey === v.blockKey && h.listedAt && new Date(h.listedAt).getTime() > at - DAY && new Date(h.listedAt).getTime() <= at).length;
    // The drop this exact version came from, or failing that the latest drop on these seats before the sale
    const drop = drops.find((d) => d.inventoryId === v.inventoryId)
      ?? drops.filter((d) => d.blockKey === v.blockKey && d.joinedAt && new Date(d.joinedAt).getTime() <= at).at(-1);
    const changePct = prev ? pctChange(v.price, prev.price) : null;
    // Every version of these seats in the 48 hours up to the sale, kept on the order so it outlives the 3-day log
    const iso = (d?: Date | null) => (d ? new Date(d).toISOString() : null);
    const trail = history
      .filter((h) => h.blockKey === v.blockKey && h.listedAt && new Date(h.listedAt).getTime() <= Math.max(at, listedAt ?? 0))
      .slice(-20)
      .map((h) => ({ inventoryId: h.inventoryId, listedAt: iso(h.listedAt), price: h.price ?? null, quantity: h.quantity ?? null, shippedAt: iso(h.shippedAt), removedAt: iso(h.removedAt) }));
    out.set(o.order_id, {
      source: classifyOrigin({ found: true, dropReason: drop?.reason, hasPrev: !!prev, changePct }),
      found: true,
      inventoryId: v.inventoryId,
      blockKey: v.blockKey,
      trail,
      listedAt: listedAt != null ? new Date(listedAt).toISOString() : null,
      minutesListed: listedAt != null ? Math.round((at - listedAt) / 60_000) : null,
      price: v.price ?? null,
      prevPrice: prev?.price ?? null,
      prevListedAt: prev?.listedAt ? new Date(prev.listedAt).toISOString() : null,
      changePct,
      versions24h,
      drop: drop ? {
        reason: drop.reason ?? 'new_seats', cutPct: drop.cutPct ?? null,
        detectedAt: drop.detectedAt ? new Date(drop.detectedAt).toISOString() : null,
        heldAt: new Date(drop.heldAt).toISOString(), joinedAt: drop.joinedAt ? new Date(drop.joinedAt).toISOString() : null,
        heldMin: drop.joinedAt ? Math.round((new Date(drop.joinedAt).getTime() - new Date(drop.heldAt).getTime()) / 60_000) : null,
      } : null,
      ticketType: ticketTypeOf(v.tags),
      shippedAt: v.shippedAt ? new Date(v.shippedAt).toISOString() : null,
      pulledMin: pulledBeforeSale(v.removedAt, o.order_date),
      depth: depths.get(o.order_id) ?? null,
      computedAt,
    });
  }
  return out;
}
