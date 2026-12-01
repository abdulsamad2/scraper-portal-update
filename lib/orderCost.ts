/**
 * What we paid for the tickets of an order, found in the purchases Automatiq records (models/purchaseModel).
 * Nothing ties a purchase to an order directly, so they are matched on what both carry: the event day, the
 * section, the row and the number of tickets, a shared word in the event name, and the purchase made after the
 * order and within a week of it. Each purchase is used once. An order with no match has no cost, and is left out
 * of profit rather than guessed.
 */
export interface CostOrder { event_name?: string; occurs_at?: string | Date | null; order_date?: string | Date | null; section?: string; row?: string; quantity?: number; status?: string }
export interface CostPurchase { eventNameNorm?: string; eventDay?: string; section?: string; row?: string; quantity?: number; amount?: number; purchaseDate?: string | Date | null }

const DAY = 86_400_000;
const SKIP = new Set(['the', 'and', 'presents', 'tour']);
const words = (t: unknown) => String(t ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((w) => w.length > 2 && !SKIP.has(w));
// "Lower Level 101" on the order is "101" on the purchase: the last word names the section on both
const section = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').pop() ?? '';
const row = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const key = (day: string, s: unknown, r: unknown, q: unknown) => `${day}|${section(s)}|${row(r)}|${Number(q) || 0}`;

/** The cost of each order that has one, in the order given: `costs[i]` belongs to `orders[i]`, null when unknown. */
export function matchCosts(orders: CostOrder[], purchases: CostPurchase[]): Array<number | null> {
  const byKey = new Map<string, Array<{ p: CostPurchase; at: number; used: boolean }>>();
  for (const p of purchases) {
    const at = p.purchaseDate ? new Date(p.purchaseDate).getTime() : NaN;
    if (!(Number(p.amount) > 0) || !p.eventDay || !Number.isFinite(at)) continue;
    const k = key(p.eventDay, p.section, p.row, p.quantity);
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push({ p, at, used: false });
  }
  for (const list of byKey.values()) list.sort((a, b) => a.at - b.at);
  const costs: Array<number | null> = orders.map(() => null);
  // Oldest order first, so two orders for the same seats' neighbours each take the purchase made for them
  const turn = orders.map((o, i) => ({ o, i, at: o.order_date ? new Date(o.order_date).getTime() : NaN, on: o.occurs_at ? new Date(o.occurs_at).getTime() : NaN }))
    .filter((x) => Number.isFinite(x.at) && Number.isFinite(x.on) && x.o.status !== 'rejected').sort((a, b) => a.at - b.at);
  for (const { o, i, at, on } of turn) {
    const name = new Set(words(o.event_name));
    // The event day is venue-local on both sides but stored differently; a late game can land a day apart
    for (const off of [0, -1, 1]) {
      const hit = (byKey.get(key(new Date(on + off * DAY).toISOString().slice(0, 10), o.section, o.row, o.quantity)) ?? [])
        .find((c) => !c.used && c.at >= at - 3_600_000 && c.at <= at + 7 * DAY && words(c.p.eventNameNorm).some((w) => name.has(w)));
      if (hit) { hit.used = true; costs[i] = Number(hit.p.amount); break; }
    }
  }
  return costs;
}
