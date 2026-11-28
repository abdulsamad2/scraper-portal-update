/**
 * Where an order's listing came from, and what it had done before the sale. Pure: no database,
 * so the Orders page (a client component) and the tests can import it. The lookups that fill
 * an OrderOrigin are in lib/orderOrigin.ts.
 */

export type OriginSource =
  | 'drop_new_seats' | 'drop_price_cut' | 'drop_returned' | 'drop_undercut'
  | 'price_cut' | 'price_raise' | 'changed' | 'unchanged' | 'unknown';

export interface OrderOrigin {
  source: OriginSource;
  /** The listing version the order was placed on was in the shipped-listing log */
  found: boolean;
  /** That version's inventory id, and the seats it belongs to across versions (blockKey) */
  inventoryId?: number | null;
  blockKey?: string | null;
  /** Every version of these seats in the 48 hours up to the sale, oldest first */
  trail?: Array<{ inventoryId: number; listedAt: string | null; price: number | null; quantity: number | null; shippedAt: string | null; removedAt: string | null }>;
  /** When this version of the listing appeared (its last change before the sale) */
  listedAt?: string | null;
  /** Minutes from that change to the order */
  minutesListed?: number | null;
  price?: number | null;
  /** The version before it on the same seats, within 48 hours */
  prevPrice?: number | null;
  prevListedAt?: string | null;
  /** % change from the previous version's price; negative is a cut */
  changePct?: number | null;
  /** Versions of these seats in the 24 hours before the order, this one included */
  versions24h?: number | null;
  /** Set when the listing came in through the drop hold */
  drop?: { reason: string; cutPct: number | null; detectedAt?: string | null; heldAt: string; joinedAt: string | null; heldMin: number | null } | null;
  /** First CSV build that shipped this version */
  shippedAt?: string | null;
  /** Minutes this listing had already been out of our CSV when it sold; null when it was still in it */
  pulledMin?: number | null;
  /** Standard / Resale · fan / Resale · broker, from the listing's tags */
  ticketType?: string | null;
  /** Other listings in the same section with at least the order's quantity, still on sale when the order arrived */
  depth?: number | null;
  computedAt: string;
}

/** One block of seats across its versions: a reprice gives the row a new inventory id but keeps these. */
export function blockKey(mappingId: unknown, section: unknown, row: unknown, seats: unknown): string {
  const t = (v: unknown) => String(v ?? '').trim().toUpperCase();
  return `${t(mappingId)}|${t(section)}|${t(row)}|${String(seats ?? '').replace(/\s+/g, '')}`;
}

/**
 * Minutes a listing had been out of our CSV when it sold, or null. A sold listing leaves the CSV because it sold,
 * after the sale; and the build that drops it runs minutes later. So only a removal well before the sale counts:
 * the marketplace kept selling a listing we had already pulled.
 */
export const PULLED_MARGIN_MIN = 5;
export function pulledBeforeSale(removedAt: unknown, orderDate: unknown): number | null {
  if (!removedAt || !orderDate) return null;
  const m = (new Date(orderDate as string).getTime() - new Date(removedAt as string).getTime()) / 60_000;
  return Number.isFinite(m) && m >= PULLED_MARGIN_MIN ? Math.round(m) : null;
}

/** A price move this small is noise from rounding and markup, not a cut or a raise. */
export const CHANGE_PCT = 5;

export function classifyOrigin(o: { found: boolean; dropReason?: string | null; hasPrev: boolean; changePct?: number | null }): OriginSource {
  if (o.dropReason) return `drop_${o.dropReason}` as OriginSource;
  if (!o.found) return 'unknown';
  if (!o.hasPrev) return 'unchanged';
  if (o.changePct != null && o.changePct <= -CHANGE_PCT) return 'price_cut';
  if (o.changePct != null && o.changePct >= CHANGE_PCT) return 'price_raise';
  return 'changed'; // a new version at about the same price: seats or quantity moved
}

export const SOURCE_LABEL: Record<OriginSource, string> = {
  drop_new_seats: 'Drop: new seats',
  drop_price_cut: 'Drop: price cut',
  drop_returned: 'Drop: came back after gone',
  drop_undercut: 'Drop: far under section',
  price_cut: 'Price cut',
  price_raise: 'Price raised',
  changed: 'Seats changed',
  unchanged: 'Unchanged listing',
  unknown: 'No listing record',
};

export function pctChange(price: number | null | undefined, prev: number | null | undefined): number | null {
  if (!(Number(price) > 0) || !(Number(prev) > 0)) return null;
  return Math.round(((Number(price) - Number(prev)) / Number(prev)) * 100);
}

const AGE_BUCKETS: Array<{ key: string; label: string; max: number }> = [
  { key: 'm15', label: 'Under 15 min', max: 15 },
  { key: 'h1', label: '15–60 min', max: 60 },
  { key: 'h6', label: '1–6 hours', max: 360 },
  { key: 'd1', label: '6–24 hours', max: 1440 },
  { key: 'd3', label: '1–3 days', max: 4320 },
  { key: 'd7', label: '3–7 days', max: 10080 },
  { key: 'old', label: '7+ days', max: Infinity },
];

/** How long the listing had sat unchanged when it sold. */
export function ageBucket(minutes: number | null | undefined): { key: string; label: string } {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return { key: 'unknown', label: 'Unknown' };
  return AGE_BUCKETS.find((b) => minutes < b.max)!;
}

export function cutBucket(changePct: number | null | undefined): { key: string; label: string } | null {
  if (changePct == null || changePct > -CHANGE_PCT) return null;
  const c = -changePct;
  return c < 25 ? { key: 'c5', label: '5–25% cut' } : c < 50 ? { key: 'c25', label: '25–50% cut' } : c < 70 ? { key: 'c50', label: '50–70% cut' } : { key: 'c70', label: '70%+ cut' };
}

/** "3h 10m", "2d 4h", "12m". */
export function minutesText(m: number | null | undefined): string {
  if (m == null || !Number.isFinite(m)) return '—';
  if (m < 60) return `${Math.max(0, Math.round(m))}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h ${Math.round(m % 60)}m`;
  return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`;
}

/** Orders whose fate is known. Open orders are left out so they do not dilute an NLA rate. */
export const SETTLED = new Set(['delivered', 'delivery_problem', 'confirmed', 'rejected']);

const LEAD_BUCKETS = [
  { key: 'h24', label: 'Under 24 hours', max: 24 },
  { key: 'd3', label: '1–3 days', max: 72 },
  { key: 'd7', label: '3–7 days', max: 168 },
  { key: 'd30', label: '7–30 days', max: 720 },
  { key: 'later', label: '30+ days', max: Infinity },
];

/** How long before the event the order was placed. */
export function leadBucket(orderDate: unknown, occursAt: unknown): { key: string; label: string } | null {
  const h = (new Date(occursAt as string).getTime() - new Date(orderDate as string).getTime()) / 3_600_000;
  if (!Number.isFinite(h)) return null;
  return LEAD_BUCKETS.find((b) => h < b.max)!;
}

const QTY_ORDER = ['1', '2', '3-4', '5+'];
export const qtyBucket = (q: number | null | undefined) => (!q || q <= 1 ? '1' : q === 2 ? '2' : q <= 4 ? '3-4' : '5+');

const DEPTH_ORDER = ['0', '1-2', '3-9', '10+'];
export const depthBucket = (d: number | null | undefined) => (d == null ? null : d === 0 ? '0' : d <= 2 ? '1-2' : d <= 9 ? '3-9' : '10+');

export interface NlaGroup { key: string; label: string; orders: number; nla: number; revenue: number; nlaRevenue: number }

type FactOrder = { status?: string | null; total?: number | null; order_date?: unknown; occurs_at?: unknown; quantity?: number | null; marketplace?: string | null; venue?: string | null };

/**
 * NLA rates from the fields every order already has, so they cover all history, not only tracked orders:
 * time before the event, quantity, marketplace (overall and in each time band) and venue.
 */
export function nlaFacts(orders: FactOrder[], minVenueOrders = 20) {
  const add = (m: Map<string, NlaGroup>, key: string, label: string, o: FactOrder) => {
    const g = m.get(key) ?? m.set(key, { key, label, orders: 0, nla: 0, revenue: 0, nlaRevenue: 0 }).get(key)!;
    const total = Number(o.total) || 0;
    g.orders++; g.revenue += total;
    if (o.status === 'rejected') { g.nla++; g.nlaRevenue += total; }
  };
  const lead = new Map<string, NlaGroup>(), qty = new Map<string, NlaGroup>(), market = new Map<string, NlaGroup>(), venue = new Map<string, NlaGroup>();
  const marketLead = new Map<string, Map<string, NlaGroup>>();
  let settled = 0, nla = 0;
  for (const o of orders) {
    if (!SETTLED.has(String(o.status))) continue;
    settled++; if (o.status === 'rejected') nla++;
    const l = leadBucket(o.order_date, o.occurs_at);
    if (l) add(lead, l.key, l.label, o);
    const q = qtyBucket(o.quantity);
    add(qty, q, q === '1' ? '1 ticket' : `${q} tickets`, o);
    const mk = o.marketplace || 'unknown';
    add(market, mk, mk, o);
    if (l) add(marketLead.get(mk) ?? marketLead.set(mk, new Map()).get(mk)!, l.key, l.label, o);
    if (o.venue) add(venue, o.venue, o.venue, o);
  }
  const leadOrder = LEAD_BUCKETS.map((b) => b.key);
  const rate = (g: NlaGroup) => (g.orders ? g.nla / g.orders : 0);
  return {
    settled, nla,
    leadBuckets: LEAD_BUCKETS.map(({ key, label }) => ({ key, label })),
    byLead: [...lead.values()].sort((a, b) => leadOrder.indexOf(a.key) - leadOrder.indexOf(b.key)),
    byQty: [...qty.values()].sort((a, b) => QTY_ORDER.indexOf(a.key) - QTY_ORDER.indexOf(b.key)),
    byMarket: [...market.values()].sort((a, b) => b.orders - a.orders),
    marketLead: Object.fromEntries([...marketLead].map(([k, m]) => [k, Object.fromEntries([...m].map(([lk, g]) => [lk, g]))])) as Record<string, Record<string, NlaGroup>>,
    // Enough orders that the rate means something, worst first
    byVenue: [...venue.values()].filter((g) => g.orders >= minVenueOrders && g.nla > 0).sort((a, b) => rate(b) - rate(a) || b.nla - a.nla).slice(0, 10),
  };
}

const INVENTORY_ORDER = ['drop_new_seats', 'drop_price_cut', 'drop_returned', 'drop_undercut', 'price_cut', 'price_raise', 'changed', 'fresh', 'week', 'old', 'unknown'];

/** The kind of inventory an order sold from, in one word: drop type, a cut, or how long an unchanged listing had sat. */
export function inventoryType(o: OrderOrigin): { key: string; label: string } {
  if (o.source === 'unchanged') {
    const m = o.minutesListed;
    if (m != null && m < 1440) return { key: 'fresh', label: 'Unchanged, listed under 1 day' };
    if (m != null && m < 10080) return { key: 'week', label: 'Unchanged 1–7 days' };
    return { key: 'old', label: 'Unchanged 7+ days' };
  }
  return { key: o.source, label: o.source === 'price_cut' ? 'Price cut (not held)' : SOURCE_LABEL[o.source] };
}

/** Settled tracked orders and their NLAs grouped by source, time unchanged, cut size, ticket type and depth. */
export function nlaBreakdown(orders: Array<{ status?: string | null; total?: number | null; origin?: OrderOrigin | null }>) {
  const groups = { source: new Map<string, NlaGroup>(), age: new Map<string, NlaGroup>(), cut: new Map<string, NlaGroup>(), type: new Map<string, NlaGroup>(), depth: new Map<string, NlaGroup>(), inventory: new Map<string, NlaGroup>(), pulled: new Map<string, NlaGroup>() };
  const add = (m: Map<string, NlaGroup>, key: string, label: string, nla: boolean, total: number) => {
    const g = m.get(key) ?? m.set(key, { key, label, orders: 0, nla: 0, revenue: 0, nlaRevenue: 0 }).get(key)!;
    g.orders++; g.revenue += total;
    if (nla) { g.nla++; g.nlaRevenue += total; }
  };
  let tracked = 0;
  for (const o of orders) {
    if (!o.origin || !SETTLED.has(String(o.status))) continue;
    tracked++;
    const nla = o.status === 'rejected';
    const total = Number(o.total) || 0;
    add(groups.source, o.origin.source, SOURCE_LABEL[o.origin.source] ?? o.origin.source, nla, total);
    const a = ageBucket(o.origin.minutesListed);
    add(groups.age, a.key, a.label, nla, total);
    const c = cutBucket(o.origin.changePct ?? (o.origin.drop?.cutPct != null ? -o.origin.drop.cutPct : null));
    if (c) add(groups.cut, c.key, c.label, nla, total);
    if (o.origin.ticketType) add(groups.type, o.origin.ticketType, o.origin.ticketType, nla, total);
    const d = depthBucket(o.origin.depth);
    if (d) add(groups.depth, d, d === '0' ? 'No other seats' : `${d} other listings`, nla, total);
    const inv = inventoryType(o.origin);
    add(groups.inventory, inv.key, inv.label, nla, total);
    if (o.origin.found) {
      const p = o.origin.pulledMin;
      if (p == null) add(groups.pulled, 'in', 'Still in our CSV when it sold', nla, total);
      else add(groups.pulled, p < 30 ? 'p30' : 'pmore', p < 30 ? 'Pulled 5–30 min before the sale' : 'Pulled 30+ min before the sale', nla, total);
    }
  }
  const ageOrder = [...AGE_BUCKETS.map((b) => b.key), 'unknown'];
  const cutOrder = ['c5', 'c25', 'c50', 'c70'];
  return {
    tracked,
    bySource: [...groups.source.values()].sort((a, b) => b.orders - a.orders),
    byAge: [...groups.age.values()].sort((a, b) => ageOrder.indexOf(a.key) - ageOrder.indexOf(b.key)),
    byCut: [...groups.cut.values()].sort((a, b) => cutOrder.indexOf(a.key) - cutOrder.indexOf(b.key)),
    byType: [...groups.type.values()].sort((a, b) => b.orders - a.orders),
    byDepth: [...groups.depth.values()].sort((a, b) => DEPTH_ORDER.indexOf(a.key) - DEPTH_ORDER.indexOf(b.key)),
    byInventory: [...groups.inventory.values()].sort((a, b) => INVENTORY_ORDER.indexOf(a.key) - INVENTORY_ORDER.indexOf(b.key)),
    byPulled: [...groups.pulled.values()].sort((a, b) => ['in', 'p30', 'pmore'].indexOf(a.key) - ['in', 'p30', 'pmore'].indexOf(b.key)),
  };
}

/** Statuses still waiting on us: the ones worth an NLA-risk flag. */
export const OPEN_STATUSES = new Set(['invoiced', 'pending', 'problem']);

/** Marketplaces that ran about twice Viagogo's NLA rate in every time band (90 days to Nov 2026). */
const RISKY_MARKETS = new Set(['seatgeek', 'gametime', 'vividseats']);

/**
 * Why an open order is more likely than most to end as an NLA, from what the order and its listing
 * history show. shortcut: fixed thresholds read off 90 days of orders (under 24 h 2.2% vs 0.6% at 30+ days,
 * 5+ tickets under 24 h 7.6%, 3–4 tickets 2.2% vs 0.5% for one); refit them from the NLA page as data grows.
 */
export function orderRisk(o: { status?: string | null; order_date?: unknown; occurs_at?: unknown; quantity?: number | null; marketplace?: string | null; origin?: OrderOrigin | null }): { level: 'high' | 'medium' | null; reasons: string[] } {
  if (!OPEN_STATUSES.has(String(o.status))) return { level: null, reasons: [] };
  const reasons: string[] = [];
  let strong = false;
  const hours = (new Date(o.occurs_at as string).getTime() - new Date(o.order_date as string).getTime()) / 3_600_000;
  const qty = Number(o.quantity) || 0;
  if (Number.isFinite(hours) && hours < 24) {
    reasons.push('under 24 h to the event');
    if (qty >= 5) { reasons.push(`${qty} tickets this close`); strong = true; }
  }
  if (qty >= 3 && qty <= 4) reasons.push(`${qty} tickets together`);
  if (RISKY_MARKETS.has(String(o.marketplace))) reasons.push('marketplace with a high NLA rate');
  const og = o.origin;
  if (og?.source.startsWith('drop_')) reasons.push('came in through the drop hold');
  if (og && (og.source === 'price_cut' || og.source.startsWith('drop_')) && og.minutesListed != null && og.minutesListed < 60) { reasons.push(`listed ${minutesText(og.minutesListed)} before the sale`); strong = true; }
  if ((og?.versions24h ?? 0) > 3) reasons.push(`${og!.versions24h} listing changes in 24 h`);
  if (og?.depth === 0) { reasons.push('no other seats in the section'); strong = true; }
  const level = strong || reasons.length >= 3 ? 'high' : reasons.length >= 2 ? 'medium' : null;
  return { level, reasons };
}

/** Orders, NLAs and money lost per week (weeks start Monday, UTC), oldest first. */
export function weeklyNla(orders: Array<{ status?: string | null; total?: number | null; order_date?: unknown }>) {
  const weeks = new Map<string, { week: string; orders: number; nla: number; nlaRevenue: number }>();
  for (const o of orders) {
    if (!SETTLED.has(String(o.status))) continue;
    const d = new Date(o.order_date as string);
    if (!Number.isFinite(d.getTime())) continue;
    const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
    const key = monday.toISOString().slice(0, 10);
    const w = weeks.get(key) ?? weeks.set(key, { week: key, orders: 0, nla: 0, nlaRevenue: 0 }).get(key)!;
    w.orders++;
    if (o.status === 'rejected') { w.nla++; w.nlaRevenue += Number(o.total) || 0; }
  }
  return [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week));
}

/** The Orders page "Listing" filter: a value of the URL param, as a Mongo condition on origin.source. */
export const ORIGIN_FILTERS: Record<string, { label: string; match: unknown }> = {
  drop: { label: 'From a drop', match: { $regex: '^drop_' } },
  price_cut: { label: 'Price cut', match: 'price_cut' },
  price_raise: { label: 'Price raised', match: 'price_raise' },
  changed: { label: 'Seats changed', match: 'changed' },
  unchanged: { label: 'Unchanged listing', match: 'unchanged' },
  unknown: { label: 'No listing record', match: 'unknown' },
};

/** "1 in 45 orders" for a rate, or null when there is none. */
export function oneIn(rate: number): string | null {
  if (!(rate > 0)) return null;
  const n = Math.round(1 / rate);
  return n <= 1 ? 'nearly every order' : `1 in ${n.toLocaleString('en-US')} orders`;
}

