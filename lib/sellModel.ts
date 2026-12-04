import { fitGlm } from './glm.ts';

/**
 * Which events will sell, learned from this account's own daily record.
 *
 * Two steps, both refitted from the data as it grows:
 *  1. What an event LIKE this one sells per day: a Poisson model (lib/glm) over every event-day on record, by days
 *     to the event, kind of event, average listing price and number of listings.
 *  2. How THIS event does against that: its own orders over the days on record, pulled toward 1 while there is
 *     little to go on (orders + 1) / (expected + 1), so one lucky sale does not make a star and one quiet week
 *     does not make a dead event.
 * The forecast for the next 7 days is step 1 for those days times step 2.
 *
 * Measured by learning from Nov 20–26, 2026 and forecasting Nov 27–Dec 2: on tixforyou the 5% of events it rated
 * highest sold 254 orders against 304 forecast and 70% of them sold; the bottom 60% had 16% selling. The portal's
 * "not selling 14+ days" label covered 628 events that went on to take 127 orders that week.
 * It must be learned per account: tixforyou's model overstated William's sales tenfold.
 * Pure: the tests and the server share it.
 */

export interface EventDay {
  id: string; date: string;
  /** Days from this day to the event */
  daysOut: number; kind: string; listings: number; avgPrice: number;
  /** Orders placed that day */
  orders: number;
}
export interface SellModel {
  /** Orders per listing per day for the reference event */
  base: number;
  weights: Record<string, number>;
  /** The level each feature is measured against */
  reference: Record<string, string>;
  eventDays: number; orders: number;
}
export interface Forecast {
  /** Over the days on record: what an event like it sells, and what this one sold */
  expected: number; actual: number; days: number;
  /** This event against events like it: 1 is the same, 2 twice as fast */
  pace: number;
  /** Orders forecast for the next 7 days, and the chance of at least one */
  next7: number; chance: number;
  /** behind: clearly slower than events like it. ahead: clearly faster. */
  verdict: 'behind' | 'ahead' | null;
}

const daysLevel = (d: number) => (d < 1 ? '0-1' : d < 3 ? '1-3' : d < 7 ? '3-7' : d < 14 ? '7-14' : d < 30 ? '14-30' : d < 60 ? '30-60' : '60+');
const sizeLevel = (n: number) => (n < 50 ? 'under50' : n < 200 ? '50-200' : n < 500 ? '200-500' : n < 1500 ? '500-1500' : '1500+');
const priceLevel = (p: number) => (p < 75 ? 'under75' : p < 150 ? '75-150' : p < 300 ? '150-300' : '300+');
const featuresOf = (d: Pick<EventDay, 'daysOut' | 'kind' | 'listings' | 'avgPrice'>) => ({ days: daysLevel(d.daysOut), kind: d.kind || 'Other', price: priceLevel(d.avgPrice), size: sizeLevel(d.listings) });

export interface Segment { key: string; listingDays: number; orders: number; events: number }
const BANDS = ['0-1', '1-3', '3-7', '7-14', '14-30', '30-60', '60+'];
/**
 * Where the listings sat and where the orders came from, over the days on record: by kind of event and by days to
 * the event. Counted, not modelled. Kinds with the most orders per listing first; days nearest the event first.
 */
export function sellThrough(rows: EventDay[]): { kinds: Segment[]; days: Segment[]; listingDays: number; orders: number; daily: Array<{ date: string; listed: number; selling: number }> } {
  const tally = (key: (r: EventDay) => string) => {
    const m = new Map<string, Segment & { ids: Set<string> }>();
    for (const r of rows) {
      if (!(r.listings > 0) || r.daysOut < -0.5) continue;
      const k = key(r), g = m.get(k) ?? m.set(k, { key: k, listingDays: 0, orders: 0, events: 0, ids: new Set() }).get(k)!;
      g.listingDays += r.listings; g.orders += r.orders; g.ids.add(r.id);
    }
    return [...m.values()].map(({ ids, ...g }) => ({ ...g, events: ids.size }));
  };
  const kinds = tally((r) => r.kind || 'Other').sort((a, b) => b.orders / b.listingDays - a.orders / a.listingDays);
  const days = tally((r) => daysLevel(r.daysOut)).sort((a, b) => BANDS.indexOf(a.key) - BANDS.indexOf(b.key));
  // Day by day: how many events were on sale, and how many of them took an order
  const byDate = new Map<string, { date: string; listed: number; selling: number }>();
  for (const r of rows) {
    if (!(r.listings > 0) || r.daysOut < -0.5) continue;
    const d = byDate.get(r.date) ?? byDate.set(r.date, { date: r.date, listed: 0, selling: 0 }).get(r.date)!;
    d.listed++; if (r.orders > 0) d.selling++;
  }
  const daily = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  return { kinds, days, listingDays: days.reduce((n, g) => n + g.listingDays, 0), orders: days.reduce((n, g) => n + g.orders, 0), daily };
}

/** Under this much there is nothing to learn from yet */
export const MIN_EVENT_DAYS = 2000, MIN_ORDERS = 40;
/** How strongly an event's own record is pulled toward events like it: worth one expected order. Of 0.3, 1 and 3, 1 forecast the following week best on both accounts. */
const PULL = 1;

export function learnSelling(rows: EventDay[]): SellModel | null {
  const use = rows.filter((r) => r.listings > 0 && r.daysOut >= -0.5);
  const orders = use.reduce((n, r) => n + r.orders, 0);
  if (use.length < MIN_EVENT_DAYS || orders < MIN_ORDERS) return null;
  const m = fitGlm({ family: 'poisson', x: use.map(featuresOf), y: use.map((r) => r.orders), exposure: use.map((r) => r.listings), reference: { days: '14-30', price: '75-150', size: '200-500' }, minCount: 30, ridge: 1 });
  if (!(m.baseline > 0) || !Number.isFinite(m.baseline)) return null;
  const reference: Record<string, string> = {};
  for (const e of m.effects) reference[e.feature] = e.reference;
  return { base: m.baseline, weights: Object.fromEntries(m.effects.filter((e) => Number.isFinite(e.ratio) && e.ratio > 0).map((e) => [`${e.feature}=${e.level}`, Math.log(e.ratio)])), reference, eventDays: use.length, orders };
}

/** Orders a day for an event like this one. A level too rare to have its own weight takes the "Other" one. */
export function expectedPerDay(m: SellModel, d: Pick<EventDay, 'daysOut' | 'kind' | 'listings' | 'avgPrice'>): number {
  let z = 0;
  for (const [k, v] of Object.entries(featuresOf(d))) z += m.weights[`${k}=${v}`] ?? (v === m.reference[k] ? 0 : m.weights[`${k}=Other`] ?? 0);
  return d.listings * m.base * Math.exp(z);
}

/**
 * Each event's record against events like it, and its next `horizon` days. `rows` are the days on record; the
 * forecast starts the day after `today` from the event's latest day on record, moving the days-to-event along.
 */
export function forecastEvents(m: SellModel, rows: EventDay[], today: string, horizon = 7): Map<string, Forecast> {
  const by = new Map<string, EventDay[]>();
  for (const r of rows) if (r.listings > 0 && r.date <= today) { const l = by.get(r.id); if (l) l.push(r); else by.set(r.id, [r]); }
  const out = new Map<string, Forecast>();
  const dayOf = (s: string) => Date.parse(`${s}T12:00:00Z`) / 86_400_000;
  for (const [id, days] of by) {
    const last = days.reduce((a, b) => (b.date > a.date ? b : a));
    // Gone from sale: nothing on record for the last two days
    if (dayOf(today) - dayOf(last.date) > 2) continue;
    let expected = 0, actual = 0;
    for (const d of days) { expected += expectedPerDay(m, d); actual += d.orders; }
    let ahead = 0;
    for (let i = 1; i <= horizon; i++) { const daysOut = last.daysOut - (dayOf(today) - dayOf(last.date)) - i; if (daysOut >= -0.5) ahead += expectedPerDay(m, { ...last, daysOut }); }
    // Nothing left to forecast (it starts within hours, or its date is unknown): no forecast, not a 0% chance
    if (!(ahead > 0)) continue;
    const pace = (actual + PULL) / (expected + PULL);
    // Orders ~ Poisson(rate × ahead) with the event's rate uncertain (gamma): the chance of none is this, not exp(-forecast)
    const chance = 1 - ((expected + PULL) / (expected + PULL + ahead)) ** (actual + PULL);
    out.set(id, { expected, actual, days: days.length, pace, next7: ahead * pace, chance, verdict: expected >= 2 && pace <= 0.4 ? 'behind' : actual >= 2 && pace >= 2 ? 'ahead' : null });
  }
  return out;
}

export interface CheckGroup { label: string; events: number; forecast: number; actual: number; sold: number }
/**
 * How the method did on its newest week: learn from the days before it, forecast it, and compare with what
 * happened. Events are grouped by forecast, highest first. Null when there is too little before that week.
 */
export function checkSelling(rows: EventDay[], today: string, horizon = 7): CheckGroup[] | null {
  const dates = [...new Set(rows.map((r) => r.date))].filter((d) => d <= today).sort();
  if (dates.length < horizon + 5) return null;
  const split = dates[dates.length - horizon - 1];
  const before = rows.filter((r) => r.date <= split), after = rows.filter((r) => r.date > split && r.date <= today);
  const m = learnSelling(before);
  if (!m) return null;
  const sold = new Map<string, number>();
  for (const r of after) sold.set(r.id, (sold.get(r.id) ?? 0) + r.orders);
  const f = [...forecastEvents(m, before, split, horizon)].filter(([id]) => sold.has(id)).sort((a, b) => b[1].next7 - a[1].next7);
  if (f.length < 40) return null;
  const cuts: Array<[string, number]> = [['Top 5%', 0.05], ['Next 10%', 0.15], ['Next 25%', 0.4], ['Bottom 60%', 1]];
  let i = 0;
  return cuts.map(([label, c]) => {
    const g = f.slice(i, (i = Math.round(f.length * c)));
    return { label, events: g.length, forecast: g.reduce((n, [, x]) => n + x.next7, 0), actual: g.reduce((n, [id]) => n + (sold.get(id) ?? 0), 0), sold: g.filter(([id]) => (sold.get(id) ?? 0) > 0).length };
  });
}
