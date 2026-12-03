/**
 * The rules behind the learning record (lib/learningRecord): which events changed markup since the last look, and
 * how the models' own past predictions turned out. Pure: the tests and the server share it.
 */

export interface Markup { base: number; standard: number; resale: number; broker: number }
export interface MarkupEvent { mapping_id: string; priceIncreasePercentage?: number | null; standardMarkupAdjustment?: number | null; resaleMarkupAdjustment?: number | null; brokerMarkupAdjustment?: number | null }
export interface MarkupChange extends Markup { _id: string; mapping_id: string; at: Date; from: Markup | null }

/** The four settings as stored: the base percentage and each ticket kind's adjustment on top of it */
export const markupOf = (e: MarkupEvent): Markup => ({ base: Number(e.priceIncreasePercentage) || 0, standard: Number(e.standardMarkupAdjustment) || 0, resale: Number(e.resaleMarkupAdjustment) || 0, broker: Number(e.brokerMarkupAdjustment) || 0 });
const same = (a: Markup, b: Markup) => a.base === b.base && a.standard === b.standard && a.resale === b.resale && a.broker === b.broker;

/**
 * One record per event whose markup differs from its last record, and a first record for an event never seen.
 * The id names the record it follows, so two servers noticing the same change write it once.
 */
export function markupChanges(events: MarkupEvent[], last: Map<string, Markup & { at: Date }>, now: Date): MarkupChange[] {
  const out: MarkupChange[] = [];
  for (const e of events) {
    const id = String(e.mapping_id ?? ''), m = markupOf(e), prev = last.get(id);
    if (!id || (prev && same(prev, m))) continue;
    out.push({ _id: `${id}:${prev ? prev.at.getTime() : 'first'}`, mapping_id: id, at: now, ...m, from: prev ? { base: prev.base, standard: prev.standard, resale: prev.resale, broker: prev.broker } : null });
  }
  return out;
}

export interface NlaGrade { orders: number; nlas: number }
/** Of the orders the model scored while they were open and that have since settled, how many at each flag ended as NLA */
export function gradeNla(predictions: Array<{ order_id: string; level: 'high' | 'medium' | null }>, statusOf: Map<string, string>): Record<'high' | 'medium' | 'none', NlaGrade> {
  const out = { high: { orders: 0, nlas: 0 }, medium: { orders: 0, nlas: 0 }, none: { orders: 0, nlas: 0 } };
  for (const p of predictions) {
    const s = statusOf.get(p.order_id);
    if (!s || !['delivered', 'delivery_problem', 'confirmed', 'rejected'].includes(s)) continue;
    const g = out[p.level ?? 'none'];
    g.orders++;
    if (s === 'rejected') g.nlas++;
  }
  return out;
}

export interface SellGrade { events: number; forecast: number; actual: number; likely: number; likelySold: number }
/**
 * Week forecasts whose week has passed, against the orders that came: in total, and for the events given a better
 * than even chance of a sale. `ordersOn` is orders by "YYYY-MM-DD:mapping_id".
 */
export function gradeSelling(predictions: Array<{ mapping_id: string; date: string; next7: number; chance: number }>, ordersOn: Map<string, number>, today: string, horizon = 7): SellGrade {
  const out = { events: 0, forecast: 0, actual: 0, likely: 0, likelySold: 0 };
  const dayAfter = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  for (const p of predictions) {
    if (dayAfter(p.date, horizon) >= today) continue; // its week is not over
    let actual = 0;
    for (let i = 1; i <= horizon; i++) actual += ordersOn.get(`${dayAfter(p.date, i)}:${p.mapping_id}`) ?? 0;
    out.events++; out.forecast += p.next7; out.actual += actual;
    if (p.chance >= 0.5) { out.likely++; if (actual > 0) out.likelySold++; }
  }
  return out;
}
