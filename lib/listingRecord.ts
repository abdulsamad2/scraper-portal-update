import dbConnect from '@/lib/dbConnect';
import { ListingVersion } from '@/models/listingVersionModel';
import { DropJoin } from '@/models/dropJoinModel';
import { Order } from '@/models/orderModel';
import { liveTimesFor } from '@/lib/syncSpeed';
import type { OrderOrigin } from '@/lib/orderOriginRules';
import type { Market } from '@/lib/syncSpeedRules';

/**
 * Everything known about one block of seats: each version we listed (price, quantity, when it appeared, shipped
 * and left the CSV), the drop holds it came through, when each version went live on each marketplace, and every
 * order placed on it. Read for the order page and the drop listing page. Server only.
 *
 * Versions come from the 3-day listing log and from the trail each order keeps for good, merged by inventory id,
 * so an old order still shows the versions it sold through.
 */

export interface RecordVersion { inventoryId: number; listedAt: string | null; price: number | null; quantity: number | null; shippedAt: string | null; removedAt: string | null; markets?: Market[] }
export interface RecordDrop { inventoryId: number; reason?: string; cutPct?: number | null; detectedAt?: string | null; heldAt: string; joinedAt?: string | null; heldPrice?: number; joinedPrice?: number; cost?: number; facePrice?: number; tags?: string; event_name?: string; event_date?: string; section?: string; row?: string; seats?: string; quantity?: number }
export interface RecordOrder { order_id: string; status?: string; reason?: string; marketplace?: string; order_date?: string; quantity?: number; total?: number; unit_price?: number; custom_inventory_id?: string; origin?: OrderOrigin | null }
export interface ListingRecord { blockKey: string | null; versions: RecordVersion[]; drops: RecordDrop[]; orders: RecordOrder[] }

const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export async function loadListingRecord({ inventoryId, blockKey: givenKey, trail = [] }: { inventoryId?: number | null; blockKey?: string | null; trail?: OrderOrigin['trail'] }): Promise<ListingRecord> {
  await dbConnect();
  let blockKey = givenKey ?? null;
  if (!blockKey && inventoryId) {
    const v = await ListingVersion.findOne({ inventoryId }, { blockKey: 1 }).lean() as { blockKey?: string } | null;
    const d = v ? null : await DropJoin.findOne({ inventoryId }, { blockKey: 1 }).lean() as { blockKey?: string } | null;
    blockKey = v?.blockKey ?? d?.blockKey ?? null;
  }
  const byBlock = blockKey ? [{ blockKey }] : [];
  const byId = inventoryId ? [{ inventoryId }] : [];
  const [logged, drops] = await Promise.all([
    byBlock.length || byId.length ? ListingVersion.find({ $or: [...byBlock, ...byId] }).sort({ listedAt: 1 }).lean() : [],
    byBlock.length || byId.length ? DropJoin.find({ $or: [...byBlock, ...byId] }).sort({ heldAt: 1 }).lean() : [],
  ]) as unknown as [Array<Record<string, unknown>>, Array<Record<string, unknown>>];

  const versions = new Map<number, RecordVersion>();
  for (const t of trail ?? []) versions.set(t.inventoryId, { ...t });
  for (const v of logged) versions.set(Number(v.inventoryId), {
    inventoryId: Number(v.inventoryId), listedAt: iso(v.listedAt), price: (v.price as number) ?? null, quantity: (v.quantity as number) ?? null,
    shippedAt: iso(v.shippedAt), removedAt: iso(v.removedAt),
  });
  for (const d of drops) if (!versions.has(Number(d.inventoryId))) versions.set(Number(d.inventoryId), {
    inventoryId: Number(d.inventoryId), listedAt: iso(d.listedAt), price: (d.heldPrice as number) ?? null, quantity: (d.quantity as number) ?? null, shippedAt: iso(d.joinedAt), removedAt: null,
  });
  const ids = [...versions.keys()];

  const orderMatch = [...(blockKey ? [{ 'origin.blockKey': blockKey }] : []), ...(ids.length ? [{ custom_inventory_id: { $in: ids.map(String) } }] : [])];
  const [orders, live] = await Promise.all([
    !orderMatch.length ? Promise.resolve([] as RecordOrder[]) : Order.find(
      { $or: orderMatch },
      { order_id: 1, status: 1, reason: 1, marketplace: 1, order_date: 1, quantity: 1, total: 1, unit_price: 1, custom_inventory_id: 1, origin: 1, _id: 0 }
    ).sort({ order_date: 1 }).lean() as unknown as Promise<RecordOrder[]>,
    liveTimesFor(ids),
  ]);
  for (const [id, m] of live) { const v = versions.get(id); if (v) v.markets = m; }

  return {
    blockKey,
    versions: [...versions.values()].sort((a, b) => String(a.listedAt ?? a.shippedAt ?? '').localeCompare(String(b.listedAt ?? b.shippedAt ?? ''))),
    drops: drops.map((d) => ({
      inventoryId: Number(d.inventoryId), reason: d.reason as string, cutPct: d.cutPct as number | null,
      detectedAt: iso(d.detectedAt), heldAt: iso(d.heldAt)!, joinedAt: iso(d.joinedAt), heldPrice: d.heldPrice as number, joinedPrice: d.joinedPrice as number,
      cost: d.cost as number, facePrice: d.facePrice as number, tags: d.tags as string,
      event_name: d.event_name as string, event_date: d.event_date as string, section: d.section as string, row: d.row as string, seats: d.seats as string, quantity: d.quantity as number,
    })),
    orders: JSON.parse(JSON.stringify(orders)),
  };
}
