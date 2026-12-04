import { fitGlm } from './glm.ts';

/**
 * The chance an open order ends as an NLA, learned from this account's own settled orders.
 *
 * A small logistic model (lib/glm), refitted from the orders on record, so it follows the account as it changes:
 * no outside service and nothing to pay for. Every input is something known the moment an order arrives.
 * Measured on orders it had never seen (tixforyou Oct–Dec 2026, and all of a second account): the 2% of orders it
 * scores highest ended as NLA 13% and 39% of the time, against 5% and 6% for the fixed checklist it replaced.
 * It does not see every NLA coming: about 6 in 10 arrive with none of these signs.
 * Pure: the tests and the server share it.
 */

export interface RiskOrder {
  order_id?: string | null; status?: string | null; order_date?: unknown; occurs_at?: unknown;
  quantity?: number | null; total?: number | null; unit_price?: number | null; marketplace?: string | null;
  from_csv?: boolean | null; pos_event_id?: string | null; event_name?: string | null; section?: string | null; row?: string | null;
  custom_inventory_id?: string | null;
}
export type Features = Record<string, string>;
export interface RiskModel {
  /** Log-odds of an NLA for an ordinary order (every feature at its reference level) */
  base: number;
  /** Log-odds added by each "feature=level" */
  weights: Record<string, number>;
  orders: number; nlas: number;
  /** How the same method did on the newest quarter of these orders when fitted without them */
  check: Record<'high' | 'medium' | 'none', { orders: number; nlas: number }> | null;
}
export interface Risk { chance: number; level: 'high' | 'medium' | null; reasons: string[] }

const SETTLED = new Set(['delivered', 'delivery_problem', 'confirmed', 'rejected']);
const HOUR = 3_600_000, DAY = 86_400_000;
const time = (d: unknown) => new Date(d as string).getTime();
const MARKETS = new Set(['viagogo', 'gametime', 'seatgeek', 'vividseats', 'go_tickets', 'tickpick']);

/** The ordinary order each sign is measured against */
const REFERENCE: Features = { csv: 'in', row: 'first', again: 'no', started: 'no', market: 'viagogo', qty: '2', price: 'under100' };

/** Flag levels: the chance of an NLA at which an order is worth buying first */
export const HIGH = 0.15, MEDIUM = 0.05;
/**
 * Under this much history the fit is not trusted and the starting weights are used. Mixing a young account's few
 * orders into the starting weights was tried and judged on its following orders: it did worse than the starting
 * weights alone on both accounts tested, so there is no in-between.
 */
export const MIN_ORDERS = 500, MIN_NLAS = 30;

/**
 * What was knowable about each order when it arrived, from the order itself and the orders before it.
 * An event's earlier NLAs are left out on purpose: counted only once each rejection was on record, they told
 * nothing (2 or more in the last 7 days: 3.3% ended as NLA, against 3.0% for a clean event).
 * Probes are lines still on sale, written as the order each would become if it sold now: they are scored against
 * the real orders and leave no trace on each other.
 */
export function featuresOf(orders: RiskOrder[], probes: RiskOrder[] = []): Map<RiskOrder, Features> {
  const probe = new Set(probes);
  const sorted = [...orders, ...probes].filter((o) => Number.isFinite(time(o.order_date))).sort((a, b) => time(a.order_date) - time(b.order_date));
  const rowSold = new Map<string, number>(), ids = new Set<string>();
  const out = new Map<RiskOrder, Features>();
  for (const o of sorted) {
    const at = time(o.order_date);
    // Orders on listings no longer in our CSV carry no event id: the name and date stand in, so they are never pooled together
    const event = String(o.pos_event_id || `${o.event_name}@${o.occurs_at}`);
    const rowKey = `${event}|${o.section}|${o.row}`.toLowerCase();
    const last = rowSold.get(rowKey);
    const id = o.custom_inventory_id ? String(o.custom_inventory_id) : '';
    const qty = Number(o.quantity) || 0;
    const price = Number(o.unit_price) || (qty ? (Number(o.total) || 0) / qty : 0);
    out.set(o, {
      csv: o.from_csv === false ? 'removed' : 'in',
      row: last == null ? 'first' : at - last < HOUR ? 'hour' : at - last < DAY ? 'day' : 'earlier',
      again: id && ids.has(id) ? 'yes' : 'no',
      started: time(o.occurs_at) < at ? 'yes' : 'no',
      market: MARKETS.has(String(o.marketplace)) ? String(o.marketplace) : 'other',
      qty: qty >= 5 ? '5plus' : qty >= 3 ? '3to4' : qty === 2 ? '2' : '1',
      price: price < 100 ? 'under100' : price < 200 ? '100to200' : 'over200',
    });
    if (probe.has(o)) continue; // a line still on sale is scored, not counted as a sale
    rowSold.set(rowKey, at);
    if (id) ids.add(id);
  }
  return out;
}

const fit = (rows: Array<{ f: Features; y: number }>): Pick<RiskModel, 'base' | 'weights'> => {
  // ridge 2: a sign seen a handful of times is pulled toward "no effect" until there is more of it
  const m = fitGlm({ family: 'logistic', x: rows.map((r) => r.f), y: rows.map((r) => r.y), reference: REFERENCE, minCount: 8, ridge: 2 });
  const base = Math.log(m.baseline / (1 - m.baseline));
  const weights = Object.fromEntries(m.effects.filter((e) => e.level !== 'Other' && Number.isFinite(e.ratio) && e.ratio > 0).map((e) => [`${e.feature}=${e.level}`, Math.log(e.ratio)]));
  return { base, weights };
};

export function chanceOf(m: Pick<RiskModel, 'base' | 'weights'>, f: Features): number {
  const z = Object.entries(f).reduce((s, [k, v]) => s + (m.weights[`${k}=${v}`] ?? 0), m.base);
  return 1 / (1 + Math.exp(-z));
}
const levelOf = (chance: number): Risk['level'] => (chance >= HIGH ? 'high' : chance >= MEDIUM ? 'medium' : null);

/**
 * Learn from settled orders. Also fits once without the newest quarter and scores that quarter, so the page can
 * say how the flags would have done on orders the model had not seen.
 Null when there is too little history.
 */
export function learnRisk(orders: RiskOrder[]): RiskModel | null {
  const f = featuresOf(orders);
  const rows = [...f].filter(([o]) => SETTLED.has(String(o.status))).map(([o, feats]) => ({ f: feats, y: o.status === 'rejected' ? 1 : 0 }));
  const nlas = rows.reduce((n, r) => n + r.y, 0);
  if (rows.length < MIN_ORDERS || nlas < MIN_NLAS) return null;
  const cut = Math.floor(rows.length * 0.75); // rows are oldest first
  let check: RiskModel['check'] = null;
  if (rows.slice(0, cut).some((r) => r.y) && rows.slice(cut).some((r) => r.y)) {
    const early = fit(rows.slice(0, cut));
    check = { high: { orders: 0, nlas: 0 }, medium: { orders: 0, nlas: 0 }, none: { orders: 0, nlas: 0 } };
    for (const r of rows.slice(cut)) { const g = check[levelOf(chanceOf(early, r.f)) ?? 'none']; g.orders++; g.nlas += r.y; }
  }
  const fitted = fit(rows);
  if (!Number.isFinite(fitted.base)) return null; // a fit that broke down is no model: the caller falls back
  return { ...fitted, orders: rows.length, nlas, check };
}

/** Used until an account has enough settled orders of its own: fitted on tixforyou and William together, June–Dec 2026. */
export const STARTING_MODEL: RiskModel = {
  base: -4.6,
  weights: {
    'csv=removed': 2.75, 'row=hour': 1.39, 'row=day': 0.72, 'row=earlier': -0.27, 'again=yes': 1.21, 'started=yes': 2.85,
    'market=gametime': 0.51, 'market=seatgeek': 0.31, 'qty=3to4': 0.35, 'qty=5plus': 0.21, 'qty=1': -0.53, 'price=100to200': 0.38, 'price=over200': 0.52,
  },
  orders: 0, nlas: 0, check: null,
};

export const marketName = (m: string) => ({ viagogo: 'StubHub / Viagogo', gametime: 'Gametime', seatgeek: 'SeatGeek', vividseats: 'Vivid Seats', go_tickets: 'Go Tickets', tickpick: 'TickPick', ticket_network_spec: 'TicketNetwork', automatiq_b2b: 'Automatiq B2B' }[m] ?? 'this marketplace');
const WORDS: Record<string, (level: string) => string> = {
  csv: () => 'the listing had already been removed from our CSV',
  row: (l) => (l === 'hour' ? 'the same row sold less than an hour earlier' : l === 'day' ? 'the same row sold in the 24 hours before' : 'the same row sold before'),
  again: () => 'this exact listing had already sold once',
  started: () => "ordered after the event's start time",
  market: (l) => `sold on ${marketName(l)}`,
  qty: (l) => (l === '5plus' ? '5 or more tickets' : l === '3to4' ? '3–4 tickets' : `${l} ticket${l === '1' ? '' : 's'}`),
  price: (l) => (l === 'over200' ? '$200 or more a ticket' : '$100–200 a ticket'),
};
/** A sign is named only when it raises the odds by half or more */
const WORTH_SAYING = Math.log(1.5);

/** The chance, the flag, and the signs behind it, strongest first. Settled orders get no flag. */
export function riskOf(m: RiskModel, f: Features, status?: string | null): Risk {
  const chance = chanceOf(m, f);
  if (SETTLED.has(String(status)) || status === 'cancelled') return { chance, level: null, reasons: [] };
  const reasons = Object.entries(f)
    .map(([k, v]) => ({ k, v, w: m.weights[`${k}=${v}`] ?? 0 }))
    .filter((s) => s.w >= WORTH_SAYING && WORDS[s.k])
    .sort((a, b) => b.w - a.w)
    .map((s) => `${WORDS[s.k](s.v)} (${Math.exp(s.w).toFixed(1)}× the odds)`);
  return { chance, level: levelOf(chance), reasons };
}

export interface NlaSources {
  orders: number; nlas: number;
  /** Each settled order falls in exactly one: sold after we had removed the listing, sold in a row that sold in the 24 hours before, or neither */
  causes: Record<'removed' | 'row' | 'none', { orders: number; nlas: number }>;
  /** Marketplaces with enough orders to compare, worst NLA rate first */
  markets: Array<{ market: string; orders: number; nlas: number }>;
  /** Where the orders on already-removed listings came in, most first: the marketplaces a removal reaches slowest */
  removedOn: Array<{ market: string; orders: number }>;
  /** Week by week, oldest first: `start` is the week's first day */
  weeks: Array<{ start: string; orders: number; nlas: number }>;
  /** By how long before the event the order came, nearest first, and by tickets in the order */
  lead: Tally[]; qty: Tally[];
}
export interface Tally { key: string; orders: number; nlas: number }
const LEADS: Array<[string, number]> = [['Under 12 hours', 12], ['12–24 hours', 24], ['1–3 days', 72], ['3–7 days', 168], ['1–2 weeks', 336], ['Over 2 weeks', Infinity]];
const QTYS: Record<string, string> = { '1': '1 ticket', '2': '2 tickets', '3to4': '3–4 tickets', '5plus': '5 or more' };
/** Where the NLAs of the settled orders placed since `since` came from. Counted, not modelled. */
export function nlaSources(orders: RiskOrder[], since: number, minMarket = 50): NlaSources {
  const out: NlaSources = { orders: 0, nlas: 0, causes: { removed: { orders: 0, nlas: 0 }, row: { orders: 0, nlas: 0 }, none: { orders: 0, nlas: 0 } }, markets: [], removedOn: [], weeks: [], lead: LEADS.map(([key]) => ({ key, orders: 0, nlas: 0 })), qty: Object.values(QTYS).map((key) => ({ key, orders: 0, nlas: 0 })) };
  const markets = new Map<string, { market: string; orders: number; nlas: number }>(), removed = new Map<string, number>();
  for (const [o, f] of featuresOf(orders)) {
    if (!SETTLED.has(String(o.status)) || time(o.order_date) < since) continue;
    const y = o.status === 'rejected' ? 1 : 0, m = String(o.marketplace || 'unknown');
    const cause = out.causes[f.csv === 'removed' ? 'removed' : f.row === 'hour' || f.row === 'day' ? 'row' : 'none'];
    const market = markets.get(m) ?? markets.set(m, { market: m, orders: 0, nlas: 0 }).get(m)!;
    const at = time(o.order_date), w = Math.floor((at - since) / (7 * DAY)), hours = (time(o.occurs_at) - at) / HOUR;
    const week = (out.weeks[w] ??= { start: new Date(since + w * 7 * DAY).toISOString().slice(0, 10), orders: 0, nlas: 0 });
    const lead = out.lead[Math.max(0, LEADS.findIndex(([, under]) => !(hours >= under)))], qty = out.qty[Object.keys(QTYS).indexOf(f.qty)];
    for (const g of [out, cause, market, week, lead, qty]) { g.orders++; g.nlas += y; }
    if (f.csv === 'removed') removed.set(m, (removed.get(m) ?? 0) + 1);
  }
  out.markets = [...markets.values()].filter((m) => m.orders >= minMarket).sort((a, b) => b.nlas / b.orders - a.nlas / a.orders);
  out.weeks = Array.from(out.weeks, (w, i) => w ?? { start: new Date(since + i * 7 * DAY).toISOString().slice(0, 10), orders: 0, nlas: 0 });
  out.removedOn = [...removed].map(([market, orders]) => ({ market, orders })).sort((a, b) => b.orders - a.orders);
  return out;
}
