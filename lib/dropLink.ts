import mongoose from 'mongoose';
import { activityLevel, type DropActivity } from '@/lib/dropLinkRules';
import { eventIndex } from '@/lib/eventIndex';
import { cached } from '@/lib/serverCache';

/**
 * What an order's seats did before it sold: drops, price cuts and vanishes on the same event, section and row in
 * the 48 hours before the sale. Reads the permanent copy (seat_drop_history) and the live seat_drops, so it covers
 * everything since drop tracking began. Server only; the rules are in lib/dropLinkRules.ts.
 */

const H = 3_600_000;
const norm = (v: unknown) => String(v ?? '').trim().toUpperCase();

export interface OrderForLink { order_id: string; order_date?: Date | string | null; pos_event_id?: string | null; section?: string | null; row?: string | null }

/** A day with fewer drops than this is the tracker warming up on a few events, not watching the book. */
const FULL_TRACKING_PER_DAY = 200;

/**
 * The first day the drop tracker watched the whole book, so older orders are not read as "no drop". The tracker
 * logged a handful of drops a day while it was being set up; counting from then would call untracked seats quiet.
 */
export function dropHistoryStart(): Promise<Date | null> {
  return cached('drop-history-start', 60 * 60_000, findHistoryStart);
}

async function findHistoryStart(): Promise<Date | null> {
  const db = mongoose.connection.db!;
  const [a, b] = await Promise.all([
    db.collection('seat_drop_history').find({}, { projection: { detectedAt: 1 } }).sort({ detectedAt: 1 }).limit(1).toArray(),
    db.collection('seat_drops').find({}, { projection: { detectedAt: 1 } }).sort({ detectedAt: 1 }).limit(1).toArray(),
  ]);
  const t = [a[0]?.detectedAt, b[0]?.detectedAt].filter(Boolean).map((d) => new Date(d).getTime());
  if (!t.length) return null;
  const oldest = new Date(Math.min(...t));
  const window = { detectedAt: { $gte: oldest, $lt: new Date(oldest.getTime() + 30 * 86_400_000) } };
  const perDay = [{ $match: window }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$detectedAt' } }, ids: { $addToSet: '$_id' } } }];
  const [h, l] = await Promise.all([db.collection('seat_drop_history').aggregate(perDay).toArray(), db.collection('seat_drops').aggregate(perDay).toArray()]);
  const days = new Map<string, Set<string>>();
  for (const d of [...h, ...l]) { const s = days.get(d._id) ?? days.set(d._id, new Set()).get(d._id)!; for (const id of d.ids) s.add(String(id)); }
  const full = [...days].filter(([, s]) => s.size >= FULL_TRACKING_PER_DAY).map(([day]) => day).sort()[0];
  return full ? new Date(`${full}T00:00:00Z`) : oldest;
}

export async function dropActivityFor(orders: OrderForLink[]): Promise<{ byOrder: Map<string, DropActivity>; coveredFrom: Date | null }> {
  const db = mongoose.connection.db!;
  const coveredFrom = await dropHistoryStart();
  const byOrder = new Map<string, DropActivity>();
  if (!coveredFrom || orders.length === 0) return { byOrder, coveredFrom };
  // A full 48 hours of history must lie before an order for "no drop" to mean anything
  const usable = orders.filter((o) => o.order_date && new Date(o.order_date).getTime() >= coveredFrom.getTime() + 48 * H);
  if (!usable.length) return { byOrder, coveredFrom };

  const eventIdOf = new Map([...(await eventIndex()).values()].filter((e) => e.Event_ID).map((e) => [String(e.mapping_id), String(e.Event_ID)]));
  const ids = [...new Set(usable.map((o) => eventIdOf.get(String(o.pos_event_id))).filter(Boolean) as string[])];
  const first = new Date(Math.min(...usable.map((o) => new Date(o.order_date!).getTime())) - 48 * H);
  const q = { eventId: { $in: ids }, detectedAt: { $gte: first } };
  const proj = { projection: { eventId: 1, section: 1, row: 1, kind: 1, detectedAt: 1, goneAt: 1, oldPrice: 1, listPrice: 1 } };
  const [archived, live] = await Promise.all([db.collection('seat_drop_history').find(q, proj).toArray(), db.collection('seat_drops').find(q, proj).toArray()]);
  const seen = new Set<string>();
  const byRow = new Map<string, Array<Record<string, unknown>>>();
  for (const d of [...live, ...archived]) {
    if (seen.has(String(d._id))) continue;
    seen.add(String(d._id));
    const k = `${d.eventId}|${norm(d.section)}|${norm(d.row)}`;
    (byRow.get(k) ?? byRow.set(k, []).get(k)!).push(d);
  }
  for (const o of usable) {
    const eid = eventIdOf.get(String(o.pos_event_id));
    const ds = eid ? byRow.get(`${eid}|${norm(o.section)}|${norm(o.row)}`) ?? [] : [];
    byOrder.set(o.order_id, activityLevel(new Date(o.order_date!).getTime(), ds.map((d) => ({
      kind: String(d.kind ?? 'new_seats'), detectedAt: new Date(d.detectedAt as Date).getTime(), goneAt: d.goneAt ? new Date(d.goneAt as Date).getTime() : null,
      oldPrice: (d.oldPrice as number) ?? null, listPrice: (d.listPrice as number) ?? null,
    }))));
  }
  return { byOrder, coveredFrom };
}
