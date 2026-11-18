/**
 * ── Event scorecard ──────────────────────────────────────────────────────────
 *
 * Which events earn their place. Every active event is scraped at the same
 * rate, but a small share of them bring almost all the orders; the rest spend
 * scrapers, cookie jars and proxies for nothing. This puts each event's orders
 * next to what it costs to carry: its listings.
 *
 * Pure: the caller reads the database and passes the rows in, so the rules can
 * be tested without one.
 */

export const RECENT_DAYS = 30;
/** An event added this recently has not had a fair chance to sell yet. */
export const NEW_EVENT_DAYS = 7;
/** Weeks of order history drawn beside each event. */
export const TREND_WEEKS = 8;
const DAY = 86_400_000;
const FAILED = new Set(['rejected', 'delivery_problem', 'problem']);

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
  /** When the event was added to the portal, which is when scraping began. Its orders can only start here. */
  addedAt: string | null;
  /** Whole days it has been active. */
  daysActive: number | null;
  listings: number;
  /** Delivered or still-open orders; failed ones are counted apart. */
  orders: number;
  ordersRecent: number;
  failed: number;
  revenue: number;
  revenueRecent: number;
  /** Revenue per 1,000 listings carried: what the event earns for its cost. */
  revenuePerThousand: number;
  avgOrder: number;
  lastOrderAt: string | null;
  status: ScoreStatus;
  /** Orders per week for the last TREND_WEEKS weeks, oldest first. */
  trend: number[];
  /** Sections that sold, best first. */
  sections: Array<{ section: string; orders: number; revenue: number }>;
}

export interface ScoreSummary {
  events: number;
  selling: number;
  quiet: number;
  never: number;
  fresh: number;
  listings: number;
  /** Listings on events that have never had an order (new events excluded). */
  listingsNeverSold: number;
  ordersRecent: number;
  revenueRecent: number;
  /** How many events bring half of the recent revenue. */
  halfRevenueEvents: number;
}

export function scoreEvents(
  events: ScoreEvent[],
  listingsByMappingId: Map<string, number>,
  orders: ScoreOrder[],
  now: number = Date.now(),
  recentDays: number = RECENT_DAYS,
): ScoreRow[] {
  const byEvent = new Map<string, ScoreOrder[]>();
  for (const o of orders) {
    const key = String(o.pos_event_id ?? '');
    if (!key) continue;
    const list = byEvent.get(key);
    if (list) list.push(o); else byEvent.set(key, [o]);
  }
  const recentFrom = now - recentDays * DAY;

  return events.map((e) => {
    const mine = byEvent.get(String(e.mapping_id)) ?? [];
    const sections = new Map<string, { section: string; orders: number; revenue: number }>();
    const trend = new Array<number>(TREND_WEEKS).fill(0);
    let ordersCount = 0, ordersRecent = 0, failed = 0, revenue = 0, revenueRecent = 0, last = 0;

    for (const o of mine) {
      if (isFailed(o.status)) { failed++; continue; }
      const at = o.order_date ? new Date(o.order_date).getTime() : 0;
      const total = o.total ?? 0;
      ordersCount++;
      revenue += total;
      if (at > last) last = at;
      if (at >= recentFrom) { ordersRecent++; revenueRecent += total; }
      const weeksAgo = Math.floor((now - at) / (7 * DAY));
      if (weeksAgo >= 0 && weeksAgo < TREND_WEEKS) trend[TREND_WEEKS - 1 - weeksAgo]++;
      const name = String(o.section ?? '').trim() || '—';
      const s = sections.get(name) ?? { section: name, orders: 0, revenue: 0 };
      s.orders++;
      s.revenue += total;
      sections.set(name, s);
    }

    const listings = listingsByMappingId.get(String(e.mapping_id)) ?? 0;
    const eventAt = e.Event_DateTime ? new Date(e.Event_DateTime).getTime() : NaN;
    const addedAt = e.createdAt ? new Date(e.createdAt).getTime() : 0;
    const status: ScoreStatus = ordersRecent > 0 ? 'selling'
      : ordersCount > 0 ? 'quiet'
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
      listings,
      orders: ordersCount,
      ordersRecent,
      failed,
      revenue,
      revenueRecent,
      revenuePerThousand: listings > 0 ? (revenue / listings) * 1000 : 0,
      avgOrder: ordersCount > 0 ? revenue / ordersCount : 0,
      lastOrderAt: last ? new Date(last).toISOString() : null,
      status,
      trend,
      sections: [...sections.values()].sort((a, b) => b.orders - a.orders || b.revenue - a.revenue),
    };
  });
}

export function summarize(rows: ScoreRow[]): ScoreSummary {
  const count = (s: ScoreStatus) => rows.filter((r) => r.status === s).length;
  const revenueRecent = rows.reduce((sum, r) => sum + r.revenueRecent, 0);
  let running = 0, halfRevenueEvents = 0;
  for (const r of [...rows].sort((a, b) => b.revenueRecent - a.revenueRecent)) {
    if (running >= revenueRecent / 2 || r.revenueRecent === 0) break;
    running += r.revenueRecent;
    halfRevenueEvents++;
  }
  return {
    events: rows.length,
    selling: count('selling'),
    quiet: count('quiet'),
    never: count('never'),
    fresh: count('new'),
    listings: rows.reduce((sum, r) => sum + r.listings, 0),
    listingsNeverSold: rows.filter((r) => r.status === 'never').reduce((sum, r) => sum + r.listings, 0),
    ordersRecent: rows.reduce((sum, r) => sum + r.ordersRecent, 0),
    revenueRecent,
    halfRevenueEvents,
  };
}

export type ScoreSort = 'revenue' | 'recent' | 'orders' | 'listings' | 'efficiency' | 'soonest' | 'lastSale' | 'worst';

/** Ordering for the table. "worst" puts the most listings with the least to show for them first. */
export function sortRows(rows: ScoreRow[], sort: ScoreSort): ScoreRow[] {
  const by: Record<ScoreSort, (a: ScoreRow, b: ScoreRow) => number> = {
    revenue: (a, b) => b.revenue - a.revenue || b.listings - a.listings,
    recent: (a, b) => b.revenueRecent - a.revenueRecent || b.revenue - a.revenue,
    orders: (a, b) => b.orders - a.orders || b.revenue - a.revenue,
    listings: (a, b) => b.listings - a.listings,
    efficiency: (a, b) => b.revenuePerThousand - a.revenuePerThousand || b.revenue - a.revenue,
    soonest: (a, b) => (a.daysOut ?? Infinity) - (b.daysOut ?? Infinity),
    lastSale: (a, b) => (b.lastOrderAt ?? '').localeCompare(a.lastOrderAt ?? '') || b.revenue - a.revenue,
    worst: (a, b) => a.revenue - b.revenue || b.listings - a.listings,
  };
  return [...rows].sort(by[sort]);
}

/** The table's filters, shared by the page and the CSV export so they cannot disagree. */
export function filterRows(rows: ScoreRow[], f: { status?: string | null; type?: string | null; q?: string | null; advice?: string | null }, recentDays: number = RECENT_DAYS): ScoreRow[] {
  const q = (f.q ?? '').trim().toLowerCase();
  return rows.filter((r) =>
    (!f.status || r.status === f.status) &&
    (!f.advice || advise(r, recentDays).key === f.advice) &&
    (!f.type || r.type === f.type) &&
    (!q || r.name.toLowerCase().includes(q) || r.venue.toLowerCase().includes(q)));
}

export const PERIODS = [30, 90, 365];
export const periodOf = (value: unknown) => (PERIODS.includes(Number(value)) ? Number(value) : RECENT_DAYS);

/* ─────────────────────────── period totals and trend ────────────────────── */

export interface Totals {
  revenue: number;
  orders: number;
  failed: number;
  /** Money per delivered sale. */
  average: number;
  /** Failed sales as a share of all sales attempted, 0-100. */
  failRate: number;
}

/** Everything sold between two moments, whatever became of the event since. */
export function totalsBetween(orders: ScoreOrder[], from: number, to: number): Totals {
  let revenue = 0, good = 0, failed = 0;
  for (const o of orders) {
    const at = o.order_date ? new Date(o.order_date).getTime() : NaN;
    if (!(at >= from && at < to)) continue;
    if (isFailed(o.status)) failed++; else { good++; revenue += o.total ?? 0; }
  }
  return { revenue, orders: good, failed, average: good ? revenue / good : 0, failRate: good + failed ? (failed / (good + failed)) * 100 : 0 };
}

/** A headline number with the same number for the period before it. */
export interface Kpi {
  current: number;
  previous: number;
  /** Change against the previous period in %, or null when there is nothing to compare with. */
  change: number | null;
}
const kpi = (current: number, previous: number): Kpi => ({ current, previous, change: previous > 0 ? ((current - previous) / previous) * 100 : null });

export interface Kpis { revenue: Kpi; orders: Kpi; average: Kpi; failRate: Kpi; eventsEarning: Kpi }

/**
 * The headline numbers for the chosen period, each beside the period of the
 * same length just before it. Sales cover every event, including ones that
 * have since been played; "events earning" covers the events listed today.
 */
export function kpis(orders: ScoreOrder[], events: ScoreEvent[], days: number, now: number = Date.now()): Kpis {
  const cur = totalsBetween(orders, now - days * DAY, now + 1);
  const prev = totalsBetween(orders, now - 2 * days * DAY, now - days * DAY);
  const active = new Set(events.map((e) => String(e.mapping_id)));
  const earning = (from: number, to: number) => {
    const seen = new Set<string>();
    for (const o of orders) {
      const at = o.order_date ? new Date(o.order_date).getTime() : NaN;
      const id = String(o.pos_event_id ?? '');
      if (at >= from && at < to && !isFailed(o.status) && active.has(id)) seen.add(id);
    }
    return seen.size;
  };
  return {
    revenue: kpi(cur.revenue, prev.revenue),
    orders: kpi(cur.orders, prev.orders),
    average: kpi(cur.average, prev.average),
    failRate: kpi(cur.failRate, prev.failRate),
    eventsEarning: kpi(earning(now - days * DAY, now + 1), earning(now - 2 * days * DAY, now - days * DAY)),
  };
}

export interface Bucket { from: string; to: string; revenue: number; orders: number; failed: number }

/** How finely each period is drawn: daily for a month, weekly for a quarter, monthly for a year. */
export const bucketDays = (days: number) => (days <= 31 ? 1 : days <= 92 ? 7 : 30);

/** Sales over the chosen period, in equal steps, oldest first. */
export function salesSeries(orders: ScoreOrder[], days: number, now: number = Date.now()): Bucket[] {
  const step = bucketDays(days) * DAY;
  const count = Math.ceil((days * DAY) / step);
  const start = now - count * step;
  const buckets: Bucket[] = Array.from({ length: count }, (_, i) => ({
    from: new Date(start + i * step).toISOString(),
    to: new Date(start + (i + 1) * step).toISOString(),
    revenue: 0, orders: 0, failed: 0,
  }));
  for (const o of orders) {
    const at = o.order_date ? new Date(o.order_date).getTime() : NaN;
    const i = Math.floor((at - start) / step);
    if (!(i >= 0 && i < count)) continue;
    if (isFailed(o.status)) buckets[i].failed++; else { buckets[i].orders++; buckets[i].revenue += o.total ?? 0; }
  }
  return buckets;
}

/* ─────────────────────────── breakdowns ─────────────────────────────────── */

/** One line of a breakdown: a group, what it carries and what it sold. */
export interface Breakdown {
  key: string;
  events?: number;
  selling?: number;
  listings: number;
  orders: number;
  failed: number;
  revenue: number;
  /** Shares of the whole, 0-100, for the side-by-side comparison. */
  listingShare: number;
  orderShare: number;
  /** Orders per 10,000 listings: how fast this group's inventory turns into sales. */
  ordersPerTenThousand: number;
  /** That rate against the rate for everything together: 2 = sells twice as fast as average. */
  vsAverage: number;
}

function finish(groups: Map<string, Omit<Breakdown, 'listingShare' | 'orderShare' | 'ordersPerTenThousand' | 'vsAverage'>>, order?: string[]): Breakdown[] {
  const all = [...groups.values()];
  const listings = all.reduce((s, g) => s + g.listings, 0);
  const orders = all.reduce((s, g) => s + g.orders, 0);
  const out = all.map((g) => ({
    ...g,
    listingShare: listings ? (g.listings / listings) * 100 : 0,
    orderShare: orders ? (g.orders / orders) * 100 : 0,
    ordersPerTenThousand: g.listings ? (g.orders / g.listings) * 10_000 : 0,
    vsAverage: g.listings && listings && orders ? (g.orders / g.listings) / (orders / listings) : 0,
  }));
  return order
    ? out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
    : out.sort((a, b) => b.revenue - a.revenue || b.listings - a.listings);
}

const blank = (key: string) => ({ key, listings: 0, orders: 0, failed: 0, revenue: 0 });

/** By event type: active events only, since listings exist only for those. */
export function byType(rows: ScoreRow[]): Breakdown[] {
  const groups = new Map<string, ReturnType<typeof blank> & { events: number; selling: number }>();
  for (const r of rows) {
    const g = groups.get(r.type) ?? { ...blank(r.type), events: 0, selling: 0 };
    g.events++;
    if (r.status === 'selling') g.selling++;
    g.listings += r.listings;
    g.orders += r.ordersRecent;
    g.failed += r.failed;
    g.revenue += r.revenueRecent;
    groups.set(r.type, g);
  }
  return finish(groups);
}

export const TIMING_BUCKETS = ['0-2 days', '3-6 days', '1-4 weeks', 'Over a month'];
export function timingBucket(days: number): string {
  return days < 3 ? TIMING_BUCKETS[0] : days < 7 ? TIMING_BUCKETS[1] : days < 30 ? TIMING_BUCKETS[2] : TIMING_BUCKETS[3];
}

/**
 * When people buy against when we list: orders by how long before the event
 * they were placed, next to today's listings by how far away their event is.
 */
export function byTiming(rows: ScoreRow[], orders: ScoreOrder[]): Breakdown[] {
  const groups = new Map(TIMING_BUCKETS.map((k) => [k, blank(k)]));
  for (const r of rows) {
    if (r.daysOut == null || r.daysOut < 0) continue;
    groups.get(timingBucket(r.daysOut))!.listings += r.listings;
  }
  for (const o of orders) {
    if (!o.order_date || !o.occurs_at) continue;
    const days = (new Date(o.occurs_at).getTime() - new Date(o.order_date).getTime()) / DAY;
    if (days < 0) continue;
    const g = groups.get(timingBucket(days))!;
    if (isFailed(o.status)) g.failed++; else { g.orders++; g.revenue += o.total ?? 0; }
  }
  return finish(groups, TIMING_BUCKETS);
}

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

export function byLevel(listingsBySection: Map<string, number>, orders: ScoreOrder[]): Breakdown[] {
  const groups = new Map<string, ReturnType<typeof blank>>();
  const group = (key: string) => groups.get(key) ?? groups.set(key, blank(key)).get(key)!;
  for (const [section, n] of listingsBySection) group(levelOf(section)).listings += n;
  for (const o of orders) {
    const g = group(levelOf(o.section));
    if (isFailed(o.status)) g.failed++; else { g.orders++; g.revenue += o.total ?? 0; }
  }
  // Tiny groups (one odd section name) only add noise.
  return finish(groups).filter((g) => g.listings >= 500 || g.orders >= 5);
}

export function byMarketplace(orders: ScoreOrder[]): Breakdown[] {
  const groups = new Map<string, ReturnType<typeof blank>>();
  for (const o of orders) {
    const key = o.marketplace || 'unknown';
    const g = groups.get(key) ?? groups.set(key, blank(key)).get(key)!;
    if (isFailed(o.status)) g.failed++; else { g.orders++; g.revenue += o.total ?? 0; }
  }
  return finish(groups);
}

/** "1 in 5", "4 in 5": a share said the way people say it. */
export function outOfTen(share: number): string {
  const n = Math.round(share / 10);
  return n <= 0 ? 'almost none' : n >= 10 ? 'almost all' : `${n} in 10`;
}

/** "3 times faster than average", "half as fast as average". */
export function speedWords(vsAverage: number): string {
  if (!(vsAverage > 0)) return 'no sales';
  if (vsAverage >= 1.5) return `${vsAverage >= 10 ? Math.round(vsAverage) : vsAverage.toFixed(1).replace(/\.0$/, '')} times faster than average`;
  if (vsAverage > 0.75) return 'about average';
  if (vsAverage > 0.4) return 'about half as fast as average';
  return `${Math.round(1 / vsAverage)} times slower than average`;
}

export type AdviceKey = 'keep' | 'watch' | 'pause' | 'stop' | 'wait' | 'new';
export interface Advice { key: AdviceKey; label: string; reason: string }

/**
 * What to do with an event, in a word and a reason. A suggestion from the
 * numbers on the page, not a rule: it knows nothing about a team, a rivalry or
 * a sale that is about to start.
 */
export function advise(r: ScoreRow, recentDays: number = RECENT_DAYS): Advice {
  const far = (r.daysOut ?? 0) > 45;
  if (r.status === 'selling') {
    return { key: 'keep', label: 'Keep', reason: `Sold ${r.ordersRecent} time${r.ordersRecent === 1 ? '' : 's'} in the last ${recentDays} days.` };
  }
  if (r.status === 'new') {
    return { key: 'new', label: 'Too new to judge', reason: `Added ${r.daysActive ?? 0} day${r.daysActive === 1 ? '' : 's'} ago.` };
  }
  if (r.status === 'quiet') {
    return { key: 'watch', label: 'Watch', reason: `Has sold before, but nothing in the last ${recentDays} days.` };
  }
  if (far) {
    return { key: 'pause', label: 'Pause until closer', reason: `No sale in ${r.daysActive ?? 0} days, and the event is still ${r.daysOut} days away. Most people buy in the last week.` };
  }
  if ((r.daysActive ?? 0) >= 30) {
    return { key: 'stop', label: 'Consider stopping', reason: `No sale in ${r.daysActive} days, and the event is ${r.daysOut != null && r.daysOut >= 0 ? `only ${r.daysOut} day${r.daysOut === 1 ? '' : 's'} away` : 'over'}.` };
  }
  return { key: 'wait', label: 'Give it time', reason: `No sale yet, but it has only been active ${r.daysActive ?? 0} days.` };
}

/** One finding: what the numbers say, and what to do about it. */
export interface Finding { text: string; action: string; view?: string }

/** Plain-language findings worth acting on, most valuable first. */
export function insights(rows: ScoreRow[], types: Breakdown[], timing: Breakdown[]): Finding[] {
  const out: Finding[] = [];
  const s = summarize(rows);
  const n = (v: number) => v.toLocaleString('en-US');

  if (s.never > 0 && s.listings > 0) {
    const share = (s.listingsNeverSold / s.listings) * 100;
    out.push({
      text: `${n(s.never)} of your ${n(s.events)} events ${s.never === 1 ? 'has' : 'have'} never sold a single ticket. ${s.never === 1 ? 'It holds' : 'They hold'} ${outOfTen(share)} of everything you list.`,
      action: 'They cost money to keep listed and bring nothing back. Look through them and stop the ones you do not expect to sell.',
      view: 'never',
    });
  }
  const farAndDead = rows.filter((r) => r.status === 'never' && (r.daysOut ?? 0) > 45);
  if (farAndDead.length > 0) {
    out.push({
      text: `${n(farAndDead.length)} of those are more than 45 days away.`,
      action: 'These are the safest to pause now and switch back on a few weeks before the date.',
      view: 'never',
    });
  }
  const late = timing.filter((t) => t.key === TIMING_BUCKETS[0] || t.key === TIMING_BUCKETS[1]);
  const lateOrders = late.reduce((sum, t) => sum + t.orderShare, 0);
  const lateListings = late.reduce((sum, t) => sum + t.listingShare, 0);
  if (lateOrders > 0) {
    out.push({
      text: `${outOfTen(lateOrders)} sales happen in the last 6 days before an event. Only ${outOfTen(lateListings)} of your listings is for an event that close to its date.`,
      action: 'Most of what you list is for events people are not buying yet. Events in their last week deserve the most attention.',
      view: 'timing',
    });
  }
  const ranked = types.filter((t) => t.listings >= 5000 && t.vsAverage > 0).sort((a, b) => b.vsAverage - a.vsAverage);
  if (ranked.length >= 2) {
    const best = ranked[0], worst = ranked[ranked.length - 1];
    out.push({
      text: `${best.key} events sell ${speedWords(best.vsAverage)}. ${worst.key} events sell ${speedWords(worst.vsAverage)}.`,
      action: `Add more ${best.key} events, and think twice before adding more ${worst.key}.`,
      view: 'types',
    });
  }
  return out;
}

/** The table as CSV, for analysis outside the portal. */
export function toCsv(rows: ScoreRow[]): string {
  const cell = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['event', 'venue', 'type', 'event_date', 'days_out', 'active_since', 'days_active', 'status', 'suggestion', 'markup_pct', 'listings', 'orders', 'orders_recent', 'failed', 'revenue', 'revenue_recent', 'avg_order', 'revenue_per_1000_listings', 'last_order', 'sections_sold'];
  const lines = rows.map((r) => [
    r.name, r.venue, r.type, r.date?.slice(0, 10) ?? '', r.daysOut ?? '', r.addedAt?.slice(0, 10) ?? '', r.daysActive ?? '', r.status, advise(r).label, r.markup ?? '', r.listings, r.orders, r.ordersRecent,
    r.failed, r.revenue.toFixed(2), r.revenueRecent.toFixed(2), r.avgOrder.toFixed(2), r.revenuePerThousand.toFixed(2),
    r.lastOrderAt?.slice(0, 10) ?? '', r.sections.map((s) => `${s.section} x${s.orders}`).join('; '),
  ].map(cell).join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}
