import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { INVENTORY_COLLECTIONS } from '@/lib/orderOrigin';
import { Order } from '@/models/orderModel';
import { cached } from '@/lib/serverCache';
import { featuresOf, learnRisk, nlaSources, riskOf, STARTING_MODEL, type Risk, type RiskModel, type RiskOrder } from '@/lib/nlaModel';

/**
 * The learned NLA risk (lib/nlaModel) for open orders, from this database's own orders.
 * It learns again every hour from the last 90 days, inside the portal: nothing is sent anywhere.
 * 90 days, not more: judged on the newest month, it did as well as 180 on tixforyou and better on William,
 * because the reasons orders fail shift over time.
 * An account with too little history yet runs on the starting weights until it has enough.
 */
const HISTORY_DAYS = 90;
// A small account may not see 30 NLAs in 90 days: it learns from up to a year before falling back to the starting weights
const LONG_DAYS = 365;
const FIELDS = { order_id: 1, status: 1, order_date: 1, occurs_at: 1, quantity: 1, total: 1, unit_price: 1, marketplace: 1, from_csv: 1, pos_event_id: 1, event_name: 1, section: 1, row: 1, custom_inventory_id: 1 };

const read = async (days: number) => {
  await dbConnect();
  return Order.find({ order_date: { $gte: new Date(Date.now() - days * 86_400_000) } }, FIELDS).lean() as unknown as Promise<RiskOrder[]>;
};
/** What the pages score against: read every two minutes at most, so a new order has its flag within about three */
const history = () => cached('nla-risk-history', 120_000, () => read(HISTORY_DAYS));

export const riskModel = (): Promise<RiskModel> => cached('nla-risk-model', 3_600_000, async () => {
  // The year is read only when 90 days are too few to learn from, and then only once an hour
  return learnRisk(await history()) ?? learnRisk(await read(LONG_DAYS)) ?? STARTING_MODEL;
});

/** Where the last 12 weeks of NLAs came from. Null when it cannot be read: a page must load without it. */
export const nlaSourcesNow = () => cached('nla-sources', 600_000, async () => nlaSources(await history(), Date.now() - 84 * 86_400_000)).catch((e) => { console.error('[nlaRisk]', e); return null; });

const OPEN = ['invoiced', 'pending', 'problem'];

export type OrderRisk = Risk & { basis: string };

/** What the flags rest on, for the hover text */
function basisOf(m: RiskModel): string {
  if (!m.orders) return 'Estimated from what other accounts taught: this one has too few settled orders and NLAs to learn from yet (it needs 500 orders and 30 NLAs).';
  const high = m.check?.high;
  return `Learned from this account's last ${m.orders.toLocaleString('en-US')} settled orders (${m.nlas} NLAs).`
    + (high?.orders ? ` Tried on its newest orders without having seen them: ${high.nlas} of ${high.orders} flagged high ended as NLA.` : '');
}

/**
 * Every open order with its risk, worked out once a minute. The pages then only look orders up, so opening the
 * Orders page does not walk a year of orders again.
 */
const openScored = () => cached('nla-risk-open', 60_000, async () => {
  const [orders, model] = await Promise.all([history(), riskModel()]);
  const out: Array<{ o: RiskOrder; r: Risk }> = [];
  for (const [o, f] of featuresOf(orders)) if (o.order_id && OPEN.includes(String(o.status))) out.push({ o, r: riskOf(model, f, o.status) });
  return { rows: out, basis: basisOf(model), learned: model.orders > 0 };
});

/** Risk for these orders, by order id. Only open orders get a flag. Never throws: a page must load without it. */
export async function risksFor(orderIds: string[]): Promise<Record<string, OrderRisk>> {
  if (!orderIds.length) return {};
  try {
    const { rows, basis } = await openScored(), want = new Set(orderIds), out: Record<string, OrderRisk> = {};
    for (const { o, r } of rows) if (r.level && want.has(o.order_id!)) out[o.order_id!] = { ...r, basis };
    return out;
  } catch (e) {
    console.error('[nlaRisk]', e);
    return {};
  }
}

export interface OpenRisk extends OrderRisk { orderId: string; eventName: string; total: number | null }
/** The open orders most likely to end as an NLA, highest chance first, with how many are flagged at each level. */
export async function openOrderRisks(limit = 5): Promise<{ high: number; medium: number; open: number; top: OpenRisk[]; basis: string } | null> {
  try {
    const { rows, basis } = await openScored();
    const flagged: OpenRisk[] = rows.filter(({ r }) => r.level).map(({ o, r }) => ({ ...r, basis, orderId: o.order_id!, eventName: String(o.event_name ?? ''), total: o.total ?? null }));
    flagged.sort((a, b) => b.chance - a.chance);
    return { high: flagged.filter((r) => r.level === 'high').length, medium: flagged.filter((r) => r.level === 'medium').length, open: rows.length, top: flagged.slice(0, limit), basis };
  } catch (e) {
    console.error('[nlaRisk]', e);
    return null;
  }
}

/** Every open order with its chance, flagged or not: what the learning record keeps to grade later. */
export async function openOrderChances(): Promise<Array<{ order_id: string; chance: number; level: Risk['level']; learned: boolean }>> {
  const { rows, learned } = await openScored();
  return rows.map(({ o, r }) => ({ order_id: o.order_id!, chance: r.chance, level: r.level, learned }));
}

export interface LineRisk extends OrderRisk { inventoryId: string; eventName: string; section: string; row: string; quantity: number; price: number; soldOrderId: string }
/**
 * Lines still on sale that would most likely end as an NLA if they sold now: the same model, asked about the order
 * each line would become. Only rows that took an order in the last 24 hours are read, because that is the one sign
 * a line can carry before it sells: a sold line leaves the inventory and a played event is deleted, so "already
 * sold" and "after the start" never show on a live line (checked on William: 0 of 823,037 lines).
 * The marketplace is not known yet, so the ordinary one is assumed.
 */
export const riskyLines = (limit = 6): Promise<{ high: number; medium: number; lines: number; rows: number; top: LineRisk[]; basis: string } | null> =>
  // The catch sits outside the cache: a failed read is tried again on the next view, not shown as "none" for ten minutes
  cached(`nla-risk-lines:${limit}`, 600_000, async () => {
    const [orders, model] = await Promise.all([history(), riskModel()]);
    const since = Date.now() - 86_400_000, key = (e: unknown, s: unknown, r: unknown) => `${e}|${s}|${r}`.toLowerCase();
    const sold = new Map<string, string>(); // row -> the order that sold in it
    for (const o of orders) if (o.pos_event_id && o.order_id && new Date(o.order_date as string).getTime() >= since) sold.set(key(o.pos_event_id, o.section, o.row), o.order_id);
    const basis = basisOf(model);
    if (!sold.size) return { high: 0, medium: 0, lines: 0, rows: 0, top: [], basis };
    const db = mongoose.connection.db!;
    const rows = orders.filter((o) => o.pos_event_id && new Date(o.order_date as string).getTime() >= since);
    // The inventory index starts with the scraper's event id, so each row is looked up by it: a handful of lines read, not the event's thousands
    const eventIds = new Map((await db.collection('events').find({ mapping_id: { $in: [...new Set(rows.map((o) => String(o.pos_event_id)))] } }, { projection: { _id: 0, mapping_id: 1, Event_ID: 1 } }).toArray()).map((e) => [String(e.mapping_id), String(e.Event_ID)]));
    const $or = [...new Map(rows.filter((o) => eventIds.has(String(o.pos_event_id))).map((o) => [key(o.pos_event_id, o.section, o.row), { eventId: eventIds.get(String(o.pos_event_id)), mapping_id: String(o.pos_event_id), section: String(o.section), row: String(o.row) }])).values()];
    const found = !$or.length ? [] : (await Promise.all(INVENTORY_COLLECTIONS.map((c) => db.collection(c)
      .find({ $or }, { projection: { _id: 0, mapping_id: 1, section: 1, row: 1, event_name: 1, event_date: 1, 'inventory.quantity': 1, 'inventory.listPrice': 1, 'inventory.inventoryId': 1 } })
      .maxTimeMS(20_000).toArray()))).flat();
    const now = new Date(), probes = new Map<RiskOrder, (typeof found)[number]>();
    for (const l of found) probes.set({ order_date: now, occurs_at: l.event_date, quantity: l.inventory?.quantity, unit_price: l.inventory?.listPrice, marketplace: 'viagogo', from_csv: true, pos_event_id: l.mapping_id, section: l.section, row: l.row, custom_inventory_id: String(l.inventory?.inventoryId ?? '') }, l);
    const f = featuresOf(orders, [...probes.keys()]), flagged: LineRisk[] = [];
    for (const [p, l] of probes) {
      const r = riskOf(model, f.get(p)!);
      if (r.level) flagged.push({ ...r, basis, inventoryId: String(p.custom_inventory_id), eventName: String(l.event_name ?? ''), section: String(l.section), row: String(l.row), quantity: Number(p.quantity) || 0, price: Number(p.unit_price) || 0, soldOrderId: sold.get(key(l.mapping_id, l.section, l.row))! });
    }
    flagged.sort((a, b) => b.chance - a.chance);
    return { high: flagged.filter((r) => r.level === 'high').length, medium: flagged.filter((r) => r.level === 'medium').length, lines: found.length, rows: $or.length, top: flagged.slice(0, limit), basis };
  }).catch((e) => { console.error('[nlaRisk lines]', e); return null; });
