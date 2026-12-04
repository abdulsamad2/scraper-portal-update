/**
 * ── Event scorecard ──────────────────────────────────────────────────────────
 *
 * For every event we list: what it has sold since we started listing it, how
 * many of those sales failed, and whether it has sold at all. Every active
 * event is scraped at the same rate, but a small share of them bring almost
 * all the sales; this shows which.
 *
 * Pure: the caller reads the database and passes the rows in, so the rules can
 * be tested without one.
 */

/** No limit: every sale since the event was listed. */
export const ALL_TIME = { from: -Infinity, to: Infinity };

/** "Sold in the last 30 days" on the page: a sale within this many days. */
export const RECENT_DAYS = 30;
/** An event added this recently has not had a fair chance to sell yet. */
export const NEW_EVENT_DAYS = 7;
const DAY = 86_400_000;
// Only a rejected sale failed; a delivery problem is still a sale (owner's rule, 2026-11-18).
const FAILED = new Set(['rejected']);

export const isFailed = (status?: string | null) => FAILED.has(status ?? '');

/** Active this long with not one order: a candidate to stop. */
export const EXCLUDE_DAYS = 14;

/** selling: sold in the last 30 days · quiet: sold before · new: under 7 days, no sale yet ·
 *  never: 7–13 days, no sale yet · dead: 14+ days and not one order. */
export type ScoreStatus = 'selling' | 'quiet' | 'never' | 'dead' | 'new';

export interface ScoreEvent {
  _id: string;
  mapping_id: string;
  Event_Name?: string;
  Venue?: string;
  Event_DateTime?: string | Date | null;
  eventType?: string | null;
  priceIncreasePercentage?: number | null;
  standardMarkupAdjustment?: number | null; resaleMarkupAdjustment?: number | null; brokerMarkupAdjustment?: number | null;
  createdAt?: string | Date | null;
  /** When scraping was last switched on. Older events lack it and fall back to createdAt. */
  scrapingStartedAt?: string | Date | null;
}

export interface ScoreOrder {
  pos_event_id?: string | null;
  /** As Automatiq names it; the only name there is once a played event has been deleted from the portal. */
  event_name?: string;
  /** Where it is held: tells apart tour dates and repeat fixtures that share a name. */
  venue?: string;
  status?: string;
  total?: number;
  section?: string;
  row?: string;
  quantity?: number;
  unit_price?: number;
  marketplace?: string;
  order_date?: string | Date | null;
  occurs_at?: string | Date | null;
  /** The listing tags Automatiq last saw, e.g. "RESALE,BROKER"; blank on most orders. */
  tags?: string | null;
  /** What we paid for these tickets, when the purchase was found (lib/orderCost). */
  cost?: number | null;
}

export interface ScoreRow {
  id: string;
  mappingId: string;
  name: string;
  venue: string;
  type: string;
  date: string | null;
  /** Whole days until the event; negative once it has passed. */
  daysOut: number | null;
  markup: number | null;
  /** What each kind of ticket ships at, as the CSV applies it: the base plus that kind's adjustment (broker takes the resale one when it has none) */
  markups: { standard: number; resale: number; broker: number } | null;
  /** When scraping was switched on (or, for events from before that was recorded, when it was added). */
  addedAt: string | null;
  /** Whole days since then. */
  daysActive: number | null;
  /** Activated under NEW_EVENT_DAYS ago: too early to judge, whether or not it has sold. */
  isNew: boolean;
  listings: number;
  /** Delivered or still-open sales since it was listed; failed ones are counted apart. */
  orders: number;
  ordersRecent: number;
  revenue: number;
  /** Seats sold, and the typical price of one sale. */
  seats: number;
  avgSale: number;
  /** Sales that were rejected, and what they were worth. */
  failed: number;
  failedValue: number;
  /** Failed sales as a share of every sale attempted, 0-100. */
  failRate: number;
  lastOrderAt: string | null;
  status: ScoreStatus;
  /** Marketplaces that sold it in the period, most sales first. */
  marketplaces: Array<{ key: string; orders: number }>;
  /** Sections that sold, best first. */
  sections: Array<{ section: string; orders: number; revenue: number }>;
}

/**
 * @param range only sales placed in this window count toward an event's sales,
 *   averages and failures. Whether it has ever sold (its status) and its last
 *   sale always look at every sale since it was listed.
 */
export function scoreEvents(
  events: ScoreEvent[],
  listingsByMappingId: Map<string, number>,
  orders: ScoreOrder[],
  now: number = Date.now(),
  range: { from: number; to: number } = ALL_TIME,
): ScoreRow[] {
  const byEvent = new Map<string, ScoreOrder[]>();
  for (const o of orders) {
    const key = String(o.pos_event_id ?? '');
    if (!key) continue;
    const list = byEvent.get(key);
    if (list) list.push(o); else byEvent.set(key, [o]);
  }
  const recentFrom = now - RECENT_DAYS * DAY;

  return events.map((e) => {
    const mine = byEvent.get(String(e.mapping_id)) ?? [];
    const sections = new Map<string, { section: string; orders: number; revenue: number }>();
    const markets = new Map<string, number>();
    let ordersCount = 0, ordersRecent = 0, failed = 0, failedValue = 0, revenue = 0, seats = 0, last = 0, everSold = 0;

    for (const o of mine) {
      const total = o.total ?? 0;
      const at = o.order_date ? new Date(o.order_date).getTime() : 0;
      const counted = at >= range.from && at < range.to;
      if (isFailed(o.status)) {
        if (counted) { failed++; failedValue += total; }
        continue;
      }
      everSold++;
      if (at > last) last = at;
      if (at >= recentFrom) ordersRecent++;
      if (!counted) continue;
      ordersCount++;
      revenue += total;
      seats += o.quantity ?? 0;
      const mk = o.marketplace || 'unknown';
      markets.set(mk, (markets.get(mk) ?? 0) + 1);
      const name = String(o.section ?? '').trim() || '—';
      const s = sections.get(name) ?? { section: name, orders: 0, revenue: 0 };
      s.orders++;
      s.revenue += total;
      sections.set(name, s);
    }

    const eventAt = e.Event_DateTime ? new Date(e.Event_DateTime).getTime() : NaN;
    const started = e.scrapingStartedAt ?? e.createdAt;
    const addedAt = started ? new Date(started).getTime() : 0;
    const isNew = addedAt > now - NEW_EVENT_DAYS * DAY;
    const status: ScoreStatus = ordersRecent > 0 ? 'selling'
      : everSold > 0 ? 'quiet'
        : isNew ? 'new'
          : addedAt && now - addedAt >= EXCLUDE_DAYS * DAY ? 'dead'
            : 'never';

    return {
      id: String(e._id),
      mappingId: String(e.mapping_id),
      name: e.Event_Name ?? '',
      venue: e.Venue ?? '',
      type: e.eventType || 'Untyped',
      date: Number.isFinite(eventAt) ? new Date(eventAt).toISOString() : null,
      daysOut: Number.isFinite(eventAt) ? Math.floor((eventAt - now) / DAY) : null,
      markup: e.priceIncreasePercentage ?? null,
      markups: e.priceIncreasePercentage == null ? null : { standard: e.priceIncreasePercentage + (e.standardMarkupAdjustment || 0), resale: e.priceIncreasePercentage + (e.resaleMarkupAdjustment || 0), broker: e.priceIncreasePercentage + (e.brokerMarkupAdjustment || e.resaleMarkupAdjustment || 0) },
      addedAt: addedAt ? new Date(addedAt).toISOString() : null,
      daysActive: addedAt ? Math.max(0, Math.floor((now - addedAt) / DAY)) : null,
      isNew,
      listings: listingsByMappingId.get(String(e.mapping_id)) ?? 0,
      orders: ordersCount,
      ordersRecent,
      revenue,
      seats,
      avgSale: ordersCount ? revenue / ordersCount : 0,
      failed,
      failedValue,
      failRate: ordersCount + failed > 0 ? (failed / (ordersCount + failed)) * 100 : 0,
      lastOrderAt: last ? new Date(last).toISOString() : null,
      status,
      marketplaces: [...markets].map(([key, n]) => ({ key, orders: n })).sort((a, b) => b.orders - a.orders),
      sections: [...sections.values()].sort((a, b) => b.orders - a.orders || b.revenue - a.revenue),
    };
  });
}

export interface ScoreSummary {
  events: number;
  /** Events with at least one sale since they were listed. */
  sold: number;
  sellingNow: number;
  /** No sale yet, new events aside (never + dead). */
  never: number;
  /** Active 14+ days without one order. */
  dead: number;
  fresh: number;
  orders: number;
  revenue: number;
  seats: number;
  /** Typical price of one sale, and failed sales as a share of all attempted (0-100). */
  avgSale: number;
  failRate: number;
  failed: number;
  failedValue: number;
  listings: number;
  /** Listings on events that have never sold (new events excluded). */
  listingsNeverSold: number;
  /** Listings on events active 14+ days without one order. */
  listingsDead: number;
}

export function summarize(rows: ScoreRow[]): ScoreSummary {
  const sum = (f: (r: ScoreRow) => number, only?: (r: ScoreRow) => boolean) =>
    rows.reduce((n, r) => n + (!only || only(r) ? f(r) : 0), 0);
  return {
    events: rows.length,
    sold: rows.filter((r) => r.orders > 0).length,
    sellingNow: rows.filter((r) => r.status === 'selling').length,
    never: rows.filter((r) => r.status === 'never' || r.status === 'dead').length,
    dead: rows.filter((r) => r.status === 'dead').length,
    fresh: rows.filter((r) => r.status === 'new').length,
    orders: sum((r) => r.orders),
    revenue: sum((r) => r.revenue),
    seats: sum((r) => r.seats),
    avgSale: sum((r) => r.orders) ? sum((r) => r.revenue) / sum((r) => r.orders) : 0,
    failRate: sum((r) => r.orders + r.failed) ? (sum((r) => r.failed) / sum((r) => r.orders + r.failed)) * 100 : 0,
    failed: sum((r) => r.failed),
    failedValue: sum((r) => r.failedValue),
    listings: sum((r) => r.listings),
    listingsNeverSold: sum((r) => r.listings, (r) => r.status === 'never' || r.status === 'dead'),
    listingsDead: sum((r) => r.listings, (r) => r.status === 'dead'),
  };
}

/** The table's tabs. */
export type ScoreView = 'all' | 'sold' | 'exclude' | 'never' | 'failed';
export const VIEWS: ScoreView[] = ['all', 'sold', 'exclude', 'never', 'failed'];

/** How long an event has been active, for the table's tabs. "new" matches isNew. */
export const AGES = [
  { key: 'new', label: 'Under 7 days', min: 0, max: NEW_EVENT_DAYS },
  { key: 'weeks', label: '1–4 weeks', min: NEW_EVENT_DAYS, max: 30 },
  { key: 'months', label: '1–3 months', min: 30, max: 90 },
  { key: 'old', label: '3+ months', min: 90, max: Infinity },
] as const;
export type ScoreAge = (typeof AGES)[number]['key'];

export function inAge(r: ScoreRow, age?: string | null): boolean {
  const a = AGES.find((x) => x.key === age);
  return !a || (r.daysActive != null && r.daysActive >= a.min && r.daysActive < a.max);
}

/** Orders on one marketplace ('unknown' for those without one); all of them when no market is picked. */
export function forMarket<T extends ScoreOrder>(orders: T[], market?: string | null): T[] {
  return market ? orders.filter((o) => (o.marketplace || 'unknown') === market) : orders;
}

export function inView(r: ScoreRow, view: ScoreView): boolean {
  return view === 'sold' ? r.orders > 0
    : view === 'never' ? r.status === 'never' || r.status === 'dead'
      : view === 'exclude' ? r.status === 'dead'
      : view === 'failed' ? r.failed > 0
        : true;
}

/** The table's filters, shared by the page and the CSV export so they cannot disagree. */
export function filterRows(rows: ScoreRow[], f: { view?: ScoreView | null; q?: string | null; age?: string | null; category?: string | null }): ScoreRow[] {
  const q = (f.q ?? '').trim().toLowerCase();
  return rows.filter((r) =>
    inView(r, f.view ?? 'all') && inAge(r, f.age) && (!f.category || r.type === f.category) &&
    (!q || r.name.toLowerCase().includes(q) || r.venue.toLowerCase().includes(q)));
}

export type ScoreSort = 'sales' | 'average' | 'money' | 'failed' | 'listedLongest' | 'soonest' | 'lastSale';
/** The sorts the table offers. "money" stays available to code but is not shown. */
export const SORTS: ScoreSort[] = ['sales', 'average', 'failed', 'listedLongest', 'soonest', 'lastSale'];

export function sortRows(rows: ScoreRow[], sort: ScoreSort): ScoreRow[] {
  const by: Record<ScoreSort, (a: ScoreRow, b: ScoreRow) => number> = {
    money: (a, b) => b.revenue - a.revenue || b.orders - a.orders,
    sales: (a, b) => b.orders - a.orders || b.revenue - a.revenue,
    average: (a, b) => b.avgSale - a.avgSale || b.orders - a.orders,
    failed: (a, b) => b.failed - a.failed || b.failRate - a.failRate,
    listedLongest: (a, b) => (b.daysActive ?? 0) - (a.daysActive ?? 0) || b.listings - a.listings,
    soonest: (a, b) => (a.daysOut ?? Infinity) - (b.daysOut ?? Infinity),
    lastSale: (a, b) => (b.lastOrderAt ?? '').localeCompare(a.lastOrderAt ?? '') || b.revenue - a.revenue,
  };
  return [...rows].sort(by[sort]);
}

/* ─────────────────────────── periods and months ─────────────────────────── */

export interface Period { key: string; label: string; from: number; to: number }

/**
 * The business runs on US Eastern time (owner's rule, 2026-11-24): a day, a month and "this month" all turn over
 * at midnight Eastern, as they do on Automatiq's own screens. Orders are stored as exact moments; only where a
 * month begins and ends is decided here. Event times are different: they stay in the venue's own local time.
 */
export const BUSINESS_ZONE = 'America/New_York';
const easternParts = new Intl.DateTimeFormat('en-US', { timeZone: BUSINESS_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** The Eastern calendar date and clock time of a moment (month is 0-based). */
export function eastern(t: number): { y: number; m: number; d: number; h: number; mi: number; s: number } {
  const p = Object.fromEntries(easternParts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month - 1, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}
/** The moment it is midnight Eastern on a calendar date: 05:00 UTC in winter, 04:00 in summer. Months may overflow. */
export function easternMidnight(y: number, m: number, d = 1): number {
  const guess = Date.UTC(y, m, d, 5);
  const e = eastern(guess);
  return guess - (Date.UTC(e.y, e.m, e.d, e.h, e.mi, e.s) - Date.UTC(y, m, d));
}

const monthStart = (y: number, m: number) => easternMidnight(y, m, 1);
const monthName = (t: number, withYear = true) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', ...(withYear ? { year: 'numeric' } : {}), timeZone: BUSINESS_ZONE }).format(new Date(t));

/**
 * The window the scorecard counts sales in. "all" is every sale since an
 * event was listed; "30d" and "7d" are the last 30 and 7 days to now; "3m" and "6m" are this calendar month and the ones before
 * it; "YYYY-MM" is one calendar month. Months run in US Eastern time.
 */
export function periodOf(key: string | null | undefined, now: number = Date.now()): Period {
  if (!key) key = monthKey(now); // opens on this month; 'all' asks for since-listed
  const { y, m } = eastern(now);
  if (key === '30d' || key === '7d') { const n = key === '7d' ? 7 : 30; return { key, label: `Last ${n} days`, from: now - n * DAY, to: Infinity }; }
  const months = key === '3m' ? 3 : key === '6m' ? 6 : 0;
  if (months) {
    const from = monthStart(y, m - months + 1);
    return { key: key!, label: `Last ${months} months (${monthName(from, false)} – ${monthName(now, false)})`, from, to: Infinity };
  }
  const one = /^(\d{4})-(\d{2})$/.exec(key ?? '');
  if (one) {
    const from = monthStart(Number(one[1]), Number(one[2]) - 1);
    return { key: key!, label: monthName(from), from, to: monthStart(Number(one[1]), Number(one[2])) };
  }
  return { key: 'all', label: 'Since each event was listed', ...ALL_TIME };
}

const shortDay = (t: number) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: BUSINESS_ZONE }).format(new Date(t));

/**
 * What a period is compared with, and the words for it. A calendar period still in progress meets the same days
 * of the month (or months) before: December 1-4 against November 1-4, never a whole November or its last four days.
 * A finished month meets the whole month before it; the last 30 days meet the 30 days before them.
 */
export function compareWith(period: Period, now: number = Date.now()): { from: number; to: number; label: string } | null {
  const span = Math.min(period.to, now) - period.from;
  if (!Number.isFinite(span) || span <= 0) return null;
  const months = period.key === '3m' ? 3 : period.key === '6m' ? 6 : /^\d{4}-\d{2}$/.test(period.key) ? 1 : 0;
  if (!months) return { from: period.from - span, to: period.from, label: `vs the ${Math.round(span / DAY)} days before` };
  const e = eastern(period.from);
  const from = monthStart(e.y, e.m - months);
  if (period.to <= now) return { from, to: period.from, label: `vs ${monthName(from, false)}` };
  // The same day and hour, that many months back. A day the earlier month does not have (the 31st) stops at its end.
  const n = eastern(now);
  const to = Math.min(easternMidnight(n.y, n.m - months, n.d) + (now - easternMidnight(n.y, n.m, n.d)), period.from);
  const a = shortDay(from), b = shortDay(to - 1);
  return { from, to, label: `vs ${a === b ? a : months === 1 ? `${a}–${b.split(' ')[1]}` : `${a} – ${b}`}` };
}

/** "2026-11" for the month a moment falls in, in US Eastern time. */
export const monthKey = (t: number) => { const e = eastern(t); return `${e.y}-${String(e.m + 1).padStart(2, '0')}`; };

export interface Totals { orders: number; failed: number; failRate: number; avgSale: number; seatsPerSale: number }

/** Every order placed in a window, whatever its event: the same count the Orders page gives. */
export function totalsIn(orders: ScoreOrder[], from: number, to: number): Totals {
  let good = 0, failed = 0, money = 0, seats = 0;
  for (const o of orders) {
    const at = o.order_date ? new Date(o.order_date).getTime() : NaN;
    if (!(at >= from && at < to)) continue;
    if (isFailed(o.status)) { failed++; continue; }
    good++;
    money += o.total ?? 0;
    seats += o.quantity ?? 0;
  }
  return {
    orders: good + failed,
    failed,
    failRate: good + failed ? (failed / (good + failed)) * 100 : 0,
    avgSale: good ? money / good : 0,
    seatsPerSale: good ? seats / good : 0,
  };
}

/** The last `count` calendar months, newest first, each with its totals. */
export function monthly(orders: ScoreOrder[], count: number, now: number = Date.now()) {
  const e = eastern(now);
  return Array.from({ length: count }, (_, i) => {
    const from = monthStart(e.y, e.m - i);
    const to = monthStart(e.y, e.m - i + 1);
    return { key: monthKey(from), label: monthName(from), current: i === 0, ...totalsIn(orders, from, to) };
  });
}

/* ─────────────────────────── sale sizes ─────────────────────────────────── */

export const SIZES = [
  { key: 'small', label: 'Small', seats: '1–2 seats', min: 0, max: 2 },
  { key: 'medium', label: 'Medium', seats: '3–4 seats', min: 3, max: 4 },
  { key: 'big', label: 'Big', seats: '5 or more seats', min: 5, max: Infinity },
] as const;

/** Sales split by how many seats were bought at once: each size's share of sales (0-100) and typical price. */
export function saleSizes(orders: ScoreOrder[]) {
  const good = orders.filter((o) => !isFailed(o.status));
  return SIZES.map((sz) => {
    const mine = good.filter((o) => (o.quantity ?? 0) >= sz.min && (o.quantity ?? 0) <= sz.max);
    const total = mine.reduce((n, o) => n + (o.total ?? 0), 0);
    return { ...sz, sales: mine.length, share: good.length ? (mine.length / good.length) * 100 : 0, avgSale: mine.length ? total / mine.length : 0 };
  });
}

/* ─────────────────────────── for the event page ─────────────────────────── */

/** "127" → "100 level", "C204" → "200 level", "FLR 3" → "Floor / GA". */
export function levelOf(section: unknown): string {
  const s = String(section ?? '').trim();
  const numbered = s.match(/^[A-Z]{0,3}\s?(\d{3,4})[A-Z]?$/i);
  if (numbered) return `${Math.floor(Number(numbered[1]) / 100)}00 level`;
  if (/floor|flr|pit|\bga\b|lawn/i.test(s)) return 'Floor / GA';
  if (/club|suite|loge|box|lounge|court|vip/i.test(s)) return 'Club / premium';
  if (/^\d{1,2}$/.test(s)) return 'Sections 1-99';
  return 'Other names';
}

/** Sales by marketplace, best first, with each one's share of sales (0-100). */
export function byMarketplace(orders: ScoreOrder[]): Array<{ key: string; orders: number; failed: number; revenue: number; orderShare: number }> {
  const groups = new Map<string, { key: string; orders: number; failed: number; revenue: number }>();
  for (const o of orders) {
    const key = o.marketplace || 'unknown';
    const g = groups.get(key) ?? groups.set(key, { key, orders: 0, failed: 0, revenue: 0 }).get(key)!;
    if (isFailed(o.status)) g.failed++; else { g.orders++; g.revenue += o.total ?? 0; }
  }
  const total = [...groups.values()].reduce((n, g) => n + g.orders, 0);
  return [...groups.values()]
    .map((g) => ({ ...g, orderShare: total ? (g.orders / total) * 100 : 0 }))
    .sort((a, b) => b.revenue - a.revenue || b.orders - a.orders);
}

/** The table as CSV, for analysis outside the portal. */
export function toCsv(rows: ScoreRow[]): string {
  const cell = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const allSales = rows.reduce((n, r) => n + r.orders, 0);
  const head = ['event', 'venue', 'category', 'event_date', 'activated', 'days_active', 'status', 'too_new', 'listings', 'sales', 'share_of_sales_pct', 'average_sale', 'seats_per_sale', 'failed_sales', 'fail_rate_pct', 'last_sale', 'marketplaces', 'sections_sold'];
  const lines = rows.map((r) => [
    r.name, r.venue, r.type, r.date?.slice(0, 10) ?? '', r.addedAt?.slice(0, 10) ?? '', r.daysActive ?? '', r.status, r.isNew ? 'yes' : '', r.listings,
    r.orders, allSales ? ((r.orders / allSales) * 100).toFixed(2) : '0', r.avgSale.toFixed(2), r.orders ? (r.seats / r.orders).toFixed(1) : '',
    r.failed, r.failRate.toFixed(1), r.lastOrderAt?.slice(0, 10) ?? '',
    r.marketplaces.map((m) => `${m.key} x${m.orders}`).join('; '),
    r.sections.map((s) => `${s.section} x${s.orders}`).join('; '),
  ].map(cell).join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}

export interface CategoryScore {
  key: string; events: number; sold: number; never: number; dead: number; fresh: number;
  orders: number; failed: number; revenue: number; avgSale: number; failRate: number;
  /** Share of all sales (0-100), and the share of its events that sold at least once in the period (0-100). */
  share: number; hitRate: number;
  /** Listings we carry for it, and what one of them earned in the period: where a listing earns its place. */
  listings: number; perListing: number;
}

/** Events grouped by category: how many we run, how many sell, and how well. Most sales first. */
export function byCategory(rows: ScoreRow[]): CategoryScore[] {
  const groups = new Map<string, ScoreRow[]>();
  for (const r of rows) (groups.get(r.type) ?? groups.set(r.type, []).get(r.type)!).push(r);
  const all = rows.reduce((n, r) => n + r.orders, 0);
  return [...groups].map(([key, rs]) => {
    const s = summarize(rs);
    return {
      key, events: s.events, sold: s.sold, never: s.never, dead: s.dead, fresh: s.fresh, orders: s.orders, failed: s.failed, revenue: s.revenue,
      avgSale: s.avgSale, failRate: s.failRate, share: all ? (s.orders / all) * 100 : 0, hitRate: s.events ? (s.sold / s.events) * 100 : 0,
      listings: s.listings, perListing: s.listings ? s.revenue / s.listings : 0,
    };
  }).sort((a, b) => b.orders - a.orders || b.events - a.events);
}

/* ─────────────────────────── what sells ──────────────────────────────────── */

export const TICKET_TYPES = ['Standard', 'Resale · fan', 'Resale · broker'] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

/** "RESALE,BROKER" / "resale broker" → Resale · broker; null when the tags say nothing. */
export function ticketTypeOf(tags?: string | null): TicketType | null {
  const t = String(tags ?? '').toUpperCase();
  if (t.includes('BROKER')) return 'Resale · broker';
  if (t.includes('RESALE') || t.includes('FAN')) return 'Resale · fan';
  if (t.includes('STANDARD')) return 'Standard';
  return null;
}

/**
 * Sales by ticket type next to what we list of each. Only tagged orders can be
 * typed, so `tagged` says how many of the sales the split rests on.
 */
export function byTicketType(orders: ScoreOrder[], listings: Map<string, number>) {
  const good = orders.filter((o) => !isFailed(o.status));
  const typed = good.map((o) => ticketTypeOf(o.tags)).filter(Boolean) as TicketType[];
  const listed = TICKET_TYPES.map((t) => listings.get(t) ?? 0);
  const allListed = listed.reduce((a, b) => a + b, 0);
  return {
    sales: good.length,
    tagged: typed.length,
    rows: TICKET_TYPES.map((t, i) => {
      const n = typed.filter((x) => x === t).length;
      return { key: t, sales: n, saleShare: typed.length ? (n / typed.length) * 100 : 0, listings: listed[i], listingShare: allListed ? (listed[i] / allListed) * 100 : 0 };
    }),
  };
}

export const QTY_BUCKETS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
/** 8 stands for 8 or more. */
export const qtyBucket = (q?: number | null) => Math.min(8, Math.max(1, Math.round(q ?? 1)));

/** Sales by seats bought at once, next to how many of our listings offer that many seats. */
export function byQuantity(orders: ScoreOrder[], listingsByQty: Map<number, number>) {
  const good = orders.filter((o) => !isFailed(o.status));
  const listed = QTY_BUCKETS.map((b) => [...listingsByQty].filter(([q]) => qtyBucket(q) === b).reduce((n, [, c]) => n + c, 0));
  const allListed = listed.reduce((a, b) => a + b, 0);
  return QTY_BUCKETS.map((b, i) => {
    const mine = good.filter((o) => qtyBucket(o.quantity) === b);
    const money = mine.reduce((n, o) => n + (o.total ?? 0), 0);
    return {
      seats: b, label: b === 8 ? '8+' : String(b), sales: mine.length,
      saleShare: good.length ? (mine.length / good.length) * 100 : 0,
      avgSale: mine.length ? money / mine.length : 0,
      listingShare: allListed ? (listed[i] / allListed) * 100 : 0,
    };
  });
}

/* ─────────────────────────── markets compared ───────────────────────────── */

export interface MarketScore {
  key: string; sales: number; failed: number; failRate: number; share: number;
  avgSale: number; avgTicket: number; seatsPerSale: number;
  /** Median days between the order and the event. */
  leadDays: number | null;
  /**
   * Where its sales sit in price among all sales of the same event, 0 = always
   * the cheapest seats, 100 = always the dearest, 50 = typical. Only events with
   * 3+ sales count. null when there are too few.
   */
  pricePosition: number | null;
  topCategory: string | null;
}

/** Each marketplace side by side: how much, how big, how early, and which end of the price range it takes. */
export function compareMarkets(orders: ScoreOrder[], categoryByEvent: Map<string, string>): MarketScore[] {
  const good = orders.filter((o) => !isFailed(o.status));
  const unit = (o: ScoreOrder) => (o.quantity ? (o.total ?? 0) / o.quantity : o.unit_price ?? 0);

  // Each sale's price rank within its event, 0..1
  const byEvent = new Map<string, ScoreOrder[]>();
  for (const o of good) { const k = String(o.pos_event_id ?? ''); if (k) (byEvent.get(k) ?? byEvent.set(k, []).get(k)!).push(o); }
  const rank = new Map<ScoreOrder, number>();
  for (const list of byEvent.values()) {
    if (list.length < 3) continue;
    const sorted = [...list].sort((a, b) => unit(a) - unit(b));
    sorted.forEach((o, i) => rank.set(o, i / (sorted.length - 1)));
  }

  const keys = [...new Set(orders.map((o) => o.marketplace || 'unknown'))];
  const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  return keys.map((key) => {
    const mine = orders.filter((o) => (o.marketplace || 'unknown') === key);
    const ok = mine.filter((o) => !isFailed(o.status));
    const money = ok.reduce((n, o) => n + (o.total ?? 0), 0);
    const seats = ok.reduce((n, o) => n + (o.quantity ?? 0), 0);
    const lead = ok.filter((o) => o.occurs_at && o.order_date)
      .map((o) => (new Date(o.occurs_at!).getTime() - new Date(o.order_date!).getTime()) / 86_400_000).filter((d) => d >= 0);
    const ranks = ok.map((o) => rank.get(o)).filter((v): v is number => v != null);
    const cats = new Map<string, number>();
    for (const o of ok) { const c = categoryByEvent.get(String(o.pos_event_id ?? '')); if (c) cats.set(c, (cats.get(c) ?? 0) + 1); }
    return {
      key, sales: ok.length, failed: mine.length - ok.length,
      failRate: mine.length ? ((mine.length - ok.length) / mine.length) * 100 : 0,
      share: good.length ? (ok.length / good.length) * 100 : 0,
      avgSale: ok.length ? money / ok.length : 0,
      avgTicket: seats ? money / seats : 0,
      seatsPerSale: ok.length ? seats / ok.length : 0,
      leadDays: median(lead),
      pricePosition: ranks.length >= 10 ? (ranks.reduce((a, b) => a + b, 0) / ranks.length) * 100 : null,
      topCategory: [...cats].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    };
  }).sort((a, b) => b.sales - a.sales);
}

/* ─────────────────────────── stock over time ────────────────────────────── */

export interface StockPoint { date: string; seats: number }

/**
 * How an event's seats on offer moved between two daily snapshots. Under 5%
 * either way is flat. null until there are two different days to compare.
 */
export function stockChange(first?: StockPoint | null, last?: StockPoint | null) {
  if (!first || !last || first.date === last.date) return null;
  const pct = first.seats ? ((last.seats - first.seats) / first.seats) * 100 : last.seats ? 100 : 0;
  const days = Math.round((Date.parse(last.date) - Date.parse(first.date)) / 86_400_000);
  return { pct, days, since: first.date, trend: pct <= -5 ? 'down' as const : pct >= 5 ? 'up' as const : 'flat' as const };
}

/** GoTickets as Automatiq names it on orders. */
export const GO_MARKET = 'go_tickets';

/* ─────────────────────────── when sales happen ──────────────────────────── */

export const LEAD_BANDS = [
  { key: '0-3', label: 'Under 3 days', min: 0, max: 3 },
  { key: '3-7', label: '3–7 days', min: 3, max: 7 },
  { key: '7-14', label: '1–2 weeks', min: 7, max: 14 },
  { key: '14-30', label: '2–4 weeks', min: 14, max: 30 },
  { key: '30-60', label: '1–2 months', min: 30, max: 60 },
  { key: '60-90', label: '2–3 months', min: 60, max: 90 },
  { key: '90+', label: '3+ months', min: 90, max: Infinity },
] as const;

export interface LeadBand {
  key: string; label: string;
  /** Sales placed this long before their event, and their share of sales and of money (0-100). */
  sales: number; saleShare: number; revenueShare: number; avgSale: number;
  /** Events this far from their date today, and their share of our listings (0-100). */
  events: number; listingShare: number;
  /** saleShare / listingShare: above 1, this window sells more than its share of the inventory. */
  pull: number | null;
}

/**
 * When buyers buy, next to where our inventory sits: sales by how long before
 * the event they were placed, against today's listings by how far off their
 * event is. Most sales come close to the date; far-out listings mostly wait.
 */
export function byLeadTime(rows: Pick<ScoreRow, 'daysOut' | 'listings'>[], orders: ScoreOrder[]): LeadBand[] {
  const good = orders.filter((o) => !isFailed(o.status) && o.occurs_at && o.order_date)
    .map((o) => ({ days: (new Date(o.occurs_at!).getTime() - new Date(o.order_date!).getTime()) / DAY, total: o.total ?? 0 }))
    .filter((o) => o.days >= 0);
  const money = good.reduce((n, o) => n + o.total, 0);
  const listings = rows.reduce((n, r) => n + (r.daysOut != null && r.daysOut >= 0 ? r.listings : 0), 0);
  return LEAD_BANDS.map((b) => {
    const sold = good.filter((o) => o.days >= b.min && o.days < b.max);
    const revenue = sold.reduce((n, o) => n + o.total, 0);
    const here = rows.filter((r) => r.daysOut != null && r.daysOut >= b.min && r.daysOut < b.max);
    const saleShare = good.length ? (sold.length / good.length) * 100 : 0;
    const listingShare = listings ? (here.reduce((n, r) => n + r.listings, 0) / listings) * 100 : 0;
    return {
      key: b.key, label: b.label, sales: sold.length, saleShare,
      revenueShare: money ? (revenue / money) * 100 : 0,
      avgSale: sold.length ? revenue / sold.length : 0,
      events: here.length, listingShare,
      pull: listingShare > 0 ? saleShare / listingShare : null,
    };
  });
}

export interface Profit { sold: number; known: number; revenue: number; cost: number; profit: number; margin: number | null; coverage: number }

/**
 * Profit on the orders whose ticket cost is known: what the buyer paid us minus what we paid for the tickets.
 * Orders with no known cost are left out of both sides, and `coverage` says what share of sold orders is counted.
 */
export function profitOf(orders: ScoreOrder[]): Profit {
  const sold = orders.filter((o) => !isFailed(o.status));
  const known = sold.filter((o) => Number(o.cost) > 0);
  const revenue = known.reduce((a, o) => a + (o.total ?? 0), 0), cost = known.reduce((a, o) => a + Number(o.cost), 0);
  return { sold: sold.length, known: known.length, revenue, cost, profit: revenue - cost, margin: revenue > 0 ? ((revenue - cost) / revenue) * 100 : null, coverage: sold.length ? (known.length / sold.length) * 100 : 0 };
}

/** The middle order value: half of the orders sold are below it. One $30,000 order moves the average, not this. */
export function medianOrder(orders: ScoreOrder[]): number | null {
  const t = orders.filter((o) => !isFailed(o.status) && (o.total ?? 0) > 0).map((o) => o.total!).sort((a, b) => a - b);
  if (!t.length) return null;
  return t.length % 2 ? t[(t.length - 1) / 2] : (t[t.length / 2 - 1] + t[t.length / 2]) / 2;
}

/** How few events carry the revenue: the number of events that together bring half of it, out of those that sold. */
export function concentration(orders: ScoreOrder[]): { events: number; half: number } {
  const by = new Map<string, number>();
  for (const o of orders) if (!isFailed(o.status) && o.pos_event_id) by.set(o.pos_event_id, (by.get(o.pos_event_id) ?? 0) + (o.total ?? 0));
  const rev = [...by.values()].sort((a, b) => b - a), all = rev.reduce((a, b) => a + b, 0);
  let acc = 0, half = 0;
  for (const r of rev) { if (acc >= all / 2) break; acc += r; half++; }
  return { events: rev.length, half };
}

/**
 * How much more an event usually sells in a week than in the week before it, by how far away it is. Orders pile up
 * as the date nears (most come in the final week), so "more than last week" alone says little: this is what to
 * expect. `lift(daysOut)` is, over every order given, the orders placed in the seven days leading up to that
 * distance divided by those placed in the seven days before; null where history is too thin to say.
 */
export function leadLift(orders: ScoreOrder[], minPerWeek = 20): (daysOut: number) => number | null {
  const byDay: number[] = [];
  for (const o of orders) {
    if (isFailed(o.status) || !o.occurs_at || !o.order_date) continue;
    const days = Math.floor((new Date(o.occurs_at).getTime() - new Date(o.order_date).getTime()) / DAY);
    if (days >= 0) byDay[days] = (byDay[days] ?? 0) + 1;
  }
  const week = (from: number) => { let n = 0; for (let d = from; d < from + 7; d++) n += byDay[d] ?? 0; return n; };
  // For an event D days away, this week's orders were placed D to D+7 days out, last week's D+7 to D+14
  return (daysOut) => {
    const d = Math.floor(Math.max(0, daysOut)), here = week(d), further = week(d + 7);
    return here >= minPerWeek && further >= minPerWeek ? here / further : null;
  };
}

/** Orders sold by weekday and by hour of the day, in the business's time zone: when buyers buy. */
export function buyingTimes(orders: ScoreOrder[]): { total: number; weekdays: number[]; hours: number[] } {
  const weekdays = Array<number>(7).fill(0), hours = Array<number>(24).fill(0);
  let total = 0;
  for (const o of orders) {
    if (isFailed(o.status) || !o.order_date) continue;
    const t = new Date(o.order_date).getTime();
    if (!Number.isFinite(t)) continue;
    const e = eastern(t);
    weekdays[new Date(Date.UTC(e.y, e.m, e.d)).getUTCDay()]++; hours[e.h]++; total++;
  }
  return { total, weekdays, hours };
}

/** The `span` hours in a row with the most orders, wrapping past midnight: [first hour, share of orders in %]. */
export function busiestHours(hours: number[], span = 4): { from: number; share: number } | null {
  const total = hours.reduce((a, b) => a + b, 0);
  if (!total) return null;
  let best = 0, at = 0;
  for (let h = 0; h < 24; h++) { let n = 0; for (let i = 0; i < span; i++) n += hours[(h + i) % 24]; if (n > best) { best = n; at = h; } }
  return { from: at, share: (best / total) * 100 };
}

/**
 * Events selling faster or slower than a week ago: orders sold in the last `days` against the `days` before.
 * Only events still to come, with at least `min` orders across both weeks, so one stray order does not make a trend.
 */
export function velocity(orders: ScoreOrder[], now: number = Date.now(), days = 7, min = 3, lift?: (daysOut: number) => number | null):
  Array<{ key: string; name: string; now: number; before: number; change: number; daysOut: number | null; expected: number | null; ahead: number | null }> {
  const span = days * 86_400_000, by = new Map<string, { name: string; now: number; before: number; at: number | null }>();
  for (const o of orders) {
    if (isFailed(o.status) || !o.pos_event_id || !o.order_date) continue;
    // An event that has taken place stops selling by itself: that is not a slowdown
    const at = o.occurs_at ? new Date(o.occurs_at).getTime() : null;
    if (at != null && at < now) continue;
    const age = now - new Date(o.order_date).getTime();
    if (age < 0 || age >= span * 2) continue;
    const e = by.get(o.pos_event_id) ?? by.set(o.pos_event_id, { name: o.event_name ?? '', now: 0, before: 0, at }).get(o.pos_event_id)!;
    if (age < span) e.now++; else e.before++;
    if (!e.name && o.event_name) e.name = o.event_name;
  }
  return [...by].map(([key, e]) => {
    const daysOut = e.at == null ? null : (e.at - now) / 86_400_000;
    // What last week's orders would become this week if the event followed the usual build-up
    const up = lift && daysOut != null && e.before > 0 ? lift(daysOut) : null;
    const expected = up == null ? null : e.before * up;
    return { key, name: e.name, now: e.now, before: e.before, change: e.now - e.before, daysOut, expected, ahead: expected == null ? null : e.now - expected };
  }).filter((e) => e.now + e.before >= min);
}
