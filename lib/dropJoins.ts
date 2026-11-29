import dbConnect from '@/lib/dbConnect';
import { DropJoin } from '@/models/dropJoinModel';
import { Order } from '@/models/orderModel';
import { joinOutcome } from '@/lib/dropHold';
import { blockKey } from '@/lib/orderOriginRules';
import { queueSyncChecks, liveTimesFor } from '@/lib/syncSpeed';
import { cached } from '@/lib/serverCache';
import { keyTime } from '@/lib/eventIndex';
import { DropSettings } from '@/models/dropSettingsModel';
import { keepFactor } from '@/lib/cutKeep';

/**
 * The drop-join log: which listings the drop hold kept out of the CSV, when each finally
 * shipped, and what its orders did after. Answers "did that NLA come in through a hold —
 * and was it a big price cut?" Written by the CSV build, read by the Drops page.
 */

export interface HeldRow {
  inventory_id: number;
  event_id: string;
  event_name: string;
  event_date: string;
  section: string;
  row: string;
  seats: string;
  quantity: number;
  list_price: number;
  reason: string;
  cutPct: number | null;
  /** When the tracker saw the drop (or the seats last went gone, for a return), ms */
  detectedAt: number | null;
  cost: number;
  face_price: number;
  tags: string;
  /** When the inventory row was created, ms */
  listed_at: number | null;
}

/**
 * Log this build's held listings, and mark the ones held earlier that ship in this build as joined.
 * shortcut: "joined" is stamped when the CSV is built, before its upload is confirmed; a failed
 * upload still counts. Move it after the upload if that ever matters. Never throws: it must not block an export.
 */
export async function recordDropJoins(held: HeldRow[], shipped: Array<{ inventory_id: number; list_price: number }>) {
  try {
    const now = new Date();
    // Held build after build, a listing keeps its first heldAt: that is when its hold began.
    const holds = held.filter((h) => h.inventory_id).map((h) => ({
      updateOne: {
        filter: { inventoryId: h.inventory_id, joinedAt: null },
        update: {
          $setOnInsert: {
            inventoryId: h.inventory_id, blockKey: blockKey(h.event_id, h.section, h.row, h.seats),
            mapping_id: h.event_id, event_name: h.event_name, event_date: h.event_date,
            section: h.section, row: h.row, seats: h.seats, quantity: h.quantity,
            reason: h.reason, cutPct: h.cutPct, detectedAt: h.detectedAt ? new Date(h.detectedAt) : null,
            cost: h.cost, facePrice: h.face_price, tags: h.tags, listedAt: h.listed_at ? new Date(h.listed_at) : null,
            heldAt: now, heldPrice: h.list_price, joinedAt: null,
          },
        },
        upsert: true,
      },
    }));
    if (holds.length) await DropJoin.bulkWrite(holds, { ordered: false });

    // A hold that has not shipped in two days never will: its seats went before it matured
    const pending = await DropJoin.find({ joinedAt: null, heldAt: { $gte: new Date(now.getTime() - 2 * 86400_000) } }, { inventoryId: 1 }).lean() as unknown as Array<{ _id: unknown; inventoryId: number }>;
    const price = new Map(shipped.map((r) => [r.inventory_id, r.list_price]));
    const joins = pending.filter((p) => price.has(p.inventoryId)).map((p) => ({
      updateOne: { filter: { _id: p._id }, update: { $set: { joinedAt: now, joinedPrice: price.get(p.inventoryId) } } },
    }));
    if (joins.length) await DropJoin.bulkWrite(joins, { ordered: false });
    // Follow every joined drop onto the marketplaces: the Drops page shows when it went live on each
    await queueSyncChecks(pending.filter((p) => price.has(p.inventoryId)).map((p) => p.inventoryId), [], now, true);
    console.log(`[CSV] Drop joins: ${holds.length} listing(s) held, ${joins.length} joined in this build`);
  } catch (error) {
    console.error('[CSV] Drop join log failed, export unaffected:', error);
  }
}

export interface DropJoinRecord {
  id: string;
  inventoryId: number;
  event_name?: string;
  event_date?: string;
  section?: string;
  row?: string;
  seats?: string;
  quantity?: number;
  reason?: string;
  cutPct?: number | null;
  detectedAt?: string | null;
  heldAt: string;
  joinedAt: string;
  heldPrice?: number;
  joinedPrice?: number;
  outcome: ReturnType<typeof joinOutcome>;
  nlaReason?: string;
  firstOrderAt?: string;
  marketplace?: string;
  /** The order behind the outcome: the NLA one if there is one, otherwise the first */
  orderId?: string;
  /** When it went live on each marketplace, from the sync check that followed it (withMarkets only) */
  markets?: Array<{ market: string; state: string; lagMin?: number | null }>;
}

type JoinDoc = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * What each joined drop's orders did. An order counts when it sold this exact listing, or a later version of the
 * same seats (a reprice gives a new inventory id) placed after the drop joined.
 */
async function withOutcomes(joins: JoinDoc[], withMarkets: boolean): Promise<DropJoinRecord[]> {
  if (joins.length === 0) return [];
  const keys = [...new Set(joins.map((j) => j.blockKey).filter(Boolean))];
  const orders = await Order.find(
    { $or: [{ custom_inventory_id: { $in: joins.map((j) => String(j.inventoryId)) } }, ...(keys.length ? [{ 'origin.blockKey': { $in: keys } }] : [])] },
    { custom_inventory_id: 1, 'origin.blockKey': 1, status: 1, reason: 1, order_date: 1, marketplace: 1, order_id: 1, _id: 0 }
  ).sort({ order_date: 1 }).lean() as unknown as Array<{ order_id: string; custom_inventory_id: string; origin?: { blockKey?: string }; status?: string; reason?: string; order_date?: Date; marketplace?: string }>;
  const live = withMarkets ? await liveTimesFor(joins.map((j) => Number(j.inventoryId))) : new Map();

  return joins.map((j) => {
    const joinedAt = new Date(j.joinedAt).getTime();
    const os = orders.filter((o) => o.custom_inventory_id === String(j.inventoryId)
      || (j.blockKey && o.origin?.blockKey === j.blockKey && o.order_date && new Date(o.order_date).getTime() >= joinedAt));
    const nla = os.find((o) => o.status === 'rejected');
    return {
      id: String(j._id), inventoryId: j.inventoryId, event_name: j.event_name, event_date: j.event_date,
      section: j.section, row: j.row, seats: j.seats, quantity: j.quantity, reason: j.reason, cutPct: j.cutPct,
      detectedAt: j.detectedAt ? new Date(j.detectedAt).toISOString() : null, markets: live.get(Number(j.inventoryId)),
      heldAt: new Date(j.heldAt).toISOString(), joinedAt: new Date(j.joinedAt).toISOString(),
      heldPrice: j.heldPrice, joinedPrice: j.joinedPrice,
      outcome: joinOutcome(os), nlaReason: nla?.reason, orderId: (nla ?? os[0])?.order_id,
      firstOrderAt: os[0]?.order_date ? new Date(os[0].order_date).toISOString() : undefined,
      marketplace: (nla ?? os[0])?.marketplace,
    };
  });
}

/** Listings that joined the CSV in the last `days`, newest first, each with what its orders did. */
export async function fetchDropJoins(days = 7, limit = 500, withMarkets = false): Promise<DropJoinRecord[]> {
  await dbConnect();
  const joins = await DropJoin.find({ joinedAt: { $gte: new Date(Date.now() - days * 86400_000) } }).sort({ joinedAt: -1 }).limit(limit).lean() as unknown as JoinDoc[];
  return withOutcomes(joins, withMarkets);
}

/** Every joined drop has an outcome, so a filter on it is applied after the order lookup, over the newest SCAN joins. */
const SCAN = 5000;

/**
 * One page of the joined-drop list, newest first, filtered by why it was held and what became of it, plus the
 * per-reason totals for the whole filtered period. `capped` is true when the period has more than SCAN joins.
 */
export function fetchDropJoinsPage(args: { from: number; reason?: string; outcome?: string; page: number; pageSize?: number }) {
  const { from, reason, outcome, page, pageSize = 50 } = args;
  return cached(`drop-joins:${keyTime(from)}:${reason ?? ''}:${outcome ?? ''}:${page}:${pageSize}`, 2 * 60_000, () => readDropJoinsPage({ from, reason, outcome, page, pageSize }));
}

async function readDropJoinsPage({ from, reason, outcome, page, pageSize }: { from: number; reason?: string; outcome?: string; page: number; pageSize: number }) {
  await dbConnect();
  const q: Record<string, unknown> = { joinedAt: Number.isFinite(from) ? { $gte: new Date(from) } : { $ne: null } };
  if (reason) q.reason = reason;
  const docs = await DropJoin.find(q).sort({ joinedAt: -1 }).limit(SCAN + 1).lean() as unknown as JoinDoc[];
  const capped = docs.length > SCAN;
  const all = await withOutcomes(docs.slice(0, SCAN), false);
  const totals = new Map<string, { reason: string; joined: number; sold: number; open: number; nla: number; none: number }>();
  for (const j of all) {
    const t = totals.get(j.reason ?? '') ?? totals.set(j.reason ?? '', { reason: j.reason ?? '', joined: 0, sold: 0, open: 0, nla: 0, none: 0 }).get(j.reason ?? '')!;
    t.joined++; t[j.outcome]++;
  }
  const filtered = outcome ? all.filter((j) => j.outcome === outcome) : all;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const slice = filtered.slice((page - 1) * pageSize, page * pageSize);
  // Marketplace times only for the rows on screen
  const live = await liveTimesFor(slice.map((j) => j.inventoryId));
  for (const j of slice) j.markets = live.get(j.inventoryId);
  return { rows: slice, total: filtered.length, pages, capped, totals: [...totals.values()].sort((a, b) => b.joined - a.joined) };
}

/** A lift lasts this long from the start of the hold; an unsold listing then goes back to its plain price. */
const KEEP_HOURS = Number(process.env.CUT_KEEP_HOURS ?? 24);

/**
 * The price lift for this build: listing id to the factor its list price is multiplied by (lib/cutKeep). Only
 * price-cut and undercut drops held in the last KEEP_HOURS, and only the exact listing that was held: a later
 * reprice gets a new id and its own plain price. Empty when the setting is off. Never throws: a build must not
 * fail over extra margin.
 */
export async function loadCutKeep(): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  try {
    const keep = (await DropSettings.findOne({ key: 'singleton' }, { cutKeepPct: 1 }).lean() as { cutKeepPct?: number } | null)?.cutKeepPct ?? 0;
    if (!(keep > 0)) return out;
    const joins = await DropJoin.find(
      { reason: { $in: ['price_cut', 'undercut'] }, cutPct: { $gt: 0 }, heldAt: { $gte: new Date(Date.now() - KEEP_HOURS * 3_600_000) } },
      { inventoryId: 1, cutPct: 1, _id: 0 },
    ).lean() as unknown as Array<{ inventoryId: number; cutPct: number }>;
    for (const j of joins) { const f = keepFactor(j.cutPct, keep); if (f > 1) out.set(j.inventoryId, f); }
    if (out.size) console.log(`[CSV] Keep ${keep}% of the cut: ${out.size} recent price-cut and undercut drop(s) eligible`);
  } catch (error) {
    console.error('[CSV] Cut-keep lift not loaded, prices unchanged:', error);
  }
  return out;
}

/** Apply the lift to a batch of CSV rows in place. */
export function applyCutKeep<T extends { inventory_id: number; list_price: number }>(rows: T[], lift: Map<number, number>): void {
  if (lift.size === 0) return;
  for (const r of rows) { const f = lift.get(r.inventory_id); if (f) r.list_price = Number((r.list_price * f).toFixed(2)); }
}
