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

/** "Selling now" means a sale within this many days. */
export const RECENT_DAYS = 30;
/** An event added this recently has not had a fair chance to sell yet. */
export const NEW_EVENT_DAYS = 7;
const DAY = 86_400_000;
// Only a rejected sale failed; a delivery problem is still a sale (owner's rule, 2026-11-18).
const FAILED = new Set(['rejected']);

export const isFailed = (status?: string | null) => FAILED.has(status ?? '');

export type ScoreStatus = 'selling' | 'quiet' | 'never' | 'new';

export interface ScoreEvent {
  _id: string;
  mapping_id: string;
  Event_Name?: string;
  Venue?: string;
  Event_DateTime?: string | Date | null;
  eventType?: string | null;
  priceIncreasePercentage?: number | null;
  createdAt?: string | Date | null;
}

export interface ScoreOrder {
  pos_event_id?: string | null;
  status?: string;
  total?: number;
  section?: string;
  row?: string;
  quantity?: number;
  unit_price?: number;
  marketplace?: string;
  order_date?: string | Date | null;
  occurs_at?: string | Date | null;
}

export interface ScoreRow {
  id: string;
  name: string;
  venue: string;
  type: string;
  date: string | null;
  /** Whole days until the event; negative once it has passed. */
  daysOut: number | null;
  markup: number | null;
  /** When the event was added to the portal, which is when we started listing it. */
  addedAt: string | null;
  /** Whole days it has been listed. */
  daysActive: number | null;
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
      const name = String(o.section ?? '').trim() || '—';
      const s = sections.get(name) ?? { section: name, orders: 0, revenue: 0 };
      s.orders++;
      s.revenue += total;
      sections.set(name, s);
    }

    const eventAt = e.Event_DateTime ? new Date(e.Event_DateTime).getTime() : NaN;
    const addedAt = e.createdAt ? new Date(e.createdAt).getTime() : 0;
    const status: ScoreStatus = ordersRecent > 0 ? 'selling'
      : everSold > 0 ? 'quiet'
        : addedAt > now - NEW_EVENT_DAYS * DAY ? 'new'
          : 'never';

    return {
      id: String(e._id),
      name: e.Event_Name ?? '',
      venue: e.Venue ?? '',
      type: e.eventType || 'Untyped',
      date: Number.isFinite(eventAt) ? new Date(eventAt).toISOString() : null,
      daysOut: Number.isFinite(eventAt) ? Math.floor((eventAt - now) / DAY) : null,
      markup: e.priceIncreasePercentage ?? null,
      addedAt: addedAt ? new Date(addedAt).toISOString() : null,
      daysActive: addedAt ? Math.max(0, Math.floor((now - addedAt) / DAY)) : null,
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
      sections: [...sections.values()].sort((a, b) => b.orders - a.orders || b.revenue - a.revenue),
    };
  });
}

export interface ScoreSummary {
  events: number;
  /** Events with at least one sale since they were listed. */
  sold: number;
  sellingNow: number;
  never: number;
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
}

export function summarize(rows: ScoreRow[]): ScoreSummary {
  const sum = (f: (r: ScoreRow) => number, only?: (r: ScoreRow) => boolean) =>
    rows.reduce((n, r) => n + (!only || only(r) ? f(r) : 0), 0);
  return {
    events: rows.length,
    sold: rows.filter((r) => r.orders > 0).length,
    sellingNow: rows.filter((r) => r.status === 'selling').length,
    never: rows.filter((r) => r.status === 'never').length,
    fresh: rows.filter((r) => r.status === 'new').length,
    orders: sum((r) => r.orders),
    revenue: sum((r) => r.revenue),
    seats: sum((r) => r.seats),
    avgSale: sum((r) => r.orders) ? sum((r) => r.revenue) / sum((r) => r.orders) : 0,
    failRate: sum((r) => r.orders + r.failed) ? (sum((r) => r.failed) / sum((r) => r.orders + r.failed)) * 100 : 0,
    failed: sum((r) => r.failed),
    failedValue: sum((r) => r.failedValue),
    listings: sum((r) => r.listings),
    listingsNeverSold: sum((r) => r.listings, (r) => r.status === 'never'),
  };
}

/** The table's tabs. */
export type ScoreView = 'all' | 'sold' | 'never' | 'failed';
export const VIEWS: ScoreView[] = ['all', 'sold', 'never', 'failed'];

export function inView(r: ScoreRow, view: ScoreView): boolean {
  return view === 'sold' ? r.orders > 0
    : view === 'never' ? r.status === 'never'
      : view === 'failed' ? r.failed > 0
        : true;
}

/** The table's filters, shared by the page and the CSV export so they cannot disagree. */
export function filterRows(rows: ScoreRow[], f: { view?: ScoreView | null; q?: string | null }): ScoreRow[] {
  const q = (f.q ?? '').trim().toLowerCase();
  return rows.filter((r) =>
    inView(r, f.view ?? 'all') &&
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

const monthStart = (y: number, m: number) => Date.UTC(y, m, 1);
const monthName = (t: number, withYear = true) =>
  new Intl.DateTimeFormat('en-US', { month: 'long', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(t));

/**
 * The window the scorecard counts sales in. "all" is every sale since an
 * event was listed; "3m" and "6m" are this calendar month and the ones before
 * it; "YYYY-MM" is one calendar month. Months run in UTC.
 */
export function periodOf(key: string | null | undefined, now: number = Date.now()): Period {
  if (!key) key = monthKey(now); // opens on this month; 'all' asks for since-listed
  const d = new Date(now);
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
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

/** "2026-11" for the month a moment falls in, in UTC. */
export const monthKey = (t: number) => new Date(t).toISOString().slice(0, 7);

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
  const d = new Date(now);
  return Array.from({ length: count }, (_, i) => {
    const from = monthStart(d.getUTCFullYear(), d.getUTCMonth() - i);
    const to = monthStart(d.getUTCFullYear(), d.getUTCMonth() - i + 1);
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
  const head = ['event', 'venue', 'type', 'event_date', 'listed_since', 'days_listed', 'status', 'listings', 'sales', 'share_of_sales_pct', 'average_sale', 'seats_per_sale', 'failed_sales', 'fail_rate_pct', 'last_sale', 'sections_sold'];
  const lines = rows.map((r) => [
    r.name, r.venue, r.type, r.date?.slice(0, 10) ?? '', r.addedAt?.slice(0, 10) ?? '', r.daysActive ?? '', r.status, r.listings,
    r.orders, allSales ? ((r.orders / allSales) * 100).toFixed(2) : '0', r.avgSale.toFixed(2), r.orders ? (r.seats / r.orders).toFixed(1) : '',
    r.failed, r.failRate.toFixed(1), r.lastOrderAt?.slice(0, 10) ?? '',
    r.sections.map((s) => `${s.section} x${s.orders}`).join('; '),
  ].map(cell).join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}
