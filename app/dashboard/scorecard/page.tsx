import Link from 'next/link';
import { Suspense } from 'react';
import AiOutlook from '@/components/AiOutlook';
import { eventIndex } from '@/lib/eventIndex';
import { MonthSwitch, CompareBars, MonthRace } from '@/components/TrendCharts';
import { sellingOutlook } from '@/lib/sellForecast';
import { openOrderRisks, riskyLines } from '@/lib/nlaRisk';
import OpenFoldOnHash from '@/components/OpenFoldOnHash';
import { userFromCookies } from '@/lib/users';
import ScorecardSkeleton from './ScorecardSkeleton';
import {
  Trophy, Search, ChevronLeft, ChevronRight, ChevronDown, Download, ArrowRight, ArrowUpRight, ArrowDownRight,
  TrendingUp, XCircle, Tag, Activity, Store, Sparkles, X, CalendarClock, LayoutGrid, DollarSign,
} from 'lucide-react';
import { loadScorecardData } from '@/lib/scorecardData';
import { marketListing } from '@/lib/listingStatus';
import FilterMenu from './FilterMenu';
import OrdersListings from './OrdersListings';
import {
  scoreEvents, summarize, sortRows, byMarketplace, NEW_EVENT_DAYS, filterRows, inView, inAge, forMarket, byCategory, byQuantity, byTicketType, byLeadTime, compareMarkets, stockChange, profitOf, medianOrder, concentration, buyingTimes, busiestHours, EXCLUDE_DAYS, AGES, periodOf, compareWith, monthKey, totalsIn, monthly, VIEWS, SORTS,
  type ScoreRow, type ScoreSort, type ScoreView, type ScoreStatus, easternMidnight,
} from '@/lib/scorecard';

/**
 * Event Scorecard — a monitoring view over every event being scraped now:
 * how the portfolio is doing against the previous period, which events and
 * marketplaces sell, which fail and which never sold. Stopped events are not
 * compared. Server-rendered; period, tab, search, sort and page live in the URL.
 */
export const dynamic = 'force-dynamic';

type Params = { tab?: string; period?: string; view?: string; sort?: string; q?: string; page?: string; market?: string; age?: string; category?: string; size?: string };

const VIEW_LABEL: Record<ScoreView, string> = { all: 'All events', sold: 'Has orders', exclude: `Not selling · ${EXCLUDE_DAYS}+ days`, never: 'Never sold', failed: 'Has NLA orders' };
const SORT_LABEL: Record<ScoreSort, string> = {
  sales: 'Most orders', average: 'Biggest average order', money: 'Most revenue', failed: 'Most NLA orders', listedLongest: 'Listed longest', soonest: 'Happening soonest', lastSale: 'Latest order',
};
const STATUS: Record<ScoreStatus, { label: string; badge: string; dot: string; bar: string; link?: Partial<Params> }> = {
  selling: { label: 'Sold in the last 30 days', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', dot: 'bg-emerald-500', bar: 'bg-emerald-500' },
  quiet: { label: 'Sold before, none in 30 days', badge: 'bg-amber-50 text-amber-700 ring-amber-600/20', dot: 'bg-amber-500', bar: 'bg-amber-400' },
  never: { label: 'No order yet · 7–13 days', badge: 'bg-slate-100 text-slate-700 ring-slate-500/20', dot: 'bg-slate-400', bar: 'bg-slate-300', link: { view: 'never' } },
  dead: { label: 'Not selling · 14+ days', badge: 'bg-rose-50 text-rose-700 ring-rose-600/20', dot: 'bg-rose-500', bar: 'bg-rose-500', link: { view: 'exclude' } },
  new: { label: 'New · too early to judge', badge: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20', dot: 'bg-indigo-300', bar: 'bg-indigo-200', link: { age: 'new', view: undefined } },
};
const SIZES_PER_PAGE = [25, 50, 100];
/** A rejection rate above 1% is shown in red (owner's rule, 2026-11-27). Judged on the figure as printed. */
const tooManyRejected = (rate: number) => Math.round(rate * 10) / 10 > 1;
/** For one marketplace: above 1%, and on at least three rejections, so a single one among few orders is not an alarm. */
const marketRejectsTooMany = (m: { failRate: number; failed: number }) => tooManyRejected(m.failRate) && m.failed >= 3;
/** The page's groups, in order: the jump bar and the group titles share these ids. */
/** Fewer orders with a known cost than this is too few to state a margin for a marketplace. */
const MIN_MARGIN_ORDERS = 20;
const TABS = [['overview', 'Overview'], ['nla', 'NLA'], ['orders', 'Orders'], ['events', 'Events']] as const;
type Tab = (typeof TABS)[number][0];
/** What each sort is for, shown in the sort menu. */
const SORT_HINT: Record<ScoreSort, string> = {
  sales: 'Events that bring the most orders',
  average: 'Where one order is worth the most',
  money: 'Events that bring the most revenue',
  failed: 'Where orders end as NLA: fix or stop these',
  listedLongest: 'Listed longest: judge these first',
  soonest: 'Event date closest: last chance to sell',
  lastSale: 'Most recent order',
};
/** 1 … 4 5 6 … 20 */
/** 0–24 as a clock hour: 19 is 7 pm, 24 and 0 are midnight. */
function hourLabel(h: number) {
  const x = ((h % 24) + 24) % 24;
  return x === 0 ? 'midnight' : x === 12 ? 'noon' : `${x % 12} ${x < 12 ? 'am' : 'pm'}`;
}

/** How far off an event is, in words. */
function inDays(d: number) {
  const n = Math.max(0, Math.round(d));
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${num(n)} days`;
}

function pageList(page: number, pages: number): Array<number | '…'> {
  const want = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  const out: Array<number | '…'> = [];
  [...want].sort((a, b) => a - b).forEach((n, i, a) => { if (i && n - a[i - 1] > 1) out.push('…'); out.push(n); });
  return out;
}
const DAY = 86_400_000;

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
/** Headline money, read at a glance: $1.96M, $169K. The exact figure is shown on hover. */
const moneyShort = (n: number) => (Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : Math.abs(n) >= 1e4 ? `$${Math.round(n / 1e3)}K` : money(n));
/** Marketplaces as people write them, not as Automatiq keys them ("go_tickets"). An unknown key is tidied, not hidden. */
const MARKET_NAMES: Record<string, string> = {
  viagogo: 'StubHub / Viagogo', seatgeek: 'SeatGeek', gametime: 'Gametime', vividseats: 'Vivid Seats', go_tickets: 'GoTickets', tickpick: 'TickPick',
  automatiq_b2b: 'Automatiq B2B', ticket_network_spec: 'TicketNetwork', ticket_evo: 'Ticket Evolution', ticketmaster: 'Ticketmaster',
};
const marketName = (k: string) => MARKET_NAMES[k] ?? k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const num = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (n: number) => (n > 0 && n < 1 ? '<1%' : `${Math.round(n)}%`);
const day = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso)) : '—';
const days = (n: number | null) => (n == null ? '—' : n === 1 ? '1 day' : `${num(n)} days`);
function ago(iso: string | null) {
  if (!iso) return 'never';
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / DAY);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}
function eventWhen(r: ScoreRow) {
  if (r.daysOut == null) return day(r.date);
  return `${day(r.date)} · ${r.daysOut === 0 ? 'today' : `in ${days(r.daysOut)}`}`;
}
/** Change against the previous period, as a percent; null when there is nothing to compare. */
const change = (now: number, before: number) => (before > 0 ? ((now - before) / before) * 100 : null);

/**
 * The page answers at once with a skeleton and streams the scorecard in when
 * its data (and the live Automatiq read) is ready. Keyed on the filters, so
 * changing one shows the skeleton again instead of freezing the old page.
 */
export default async function ScorecardPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  return (
    <Suspense key={JSON.stringify(params)} fallback={<ScorecardSkeleton />}>
      <Scorecard params={params} />
    </Suspense>
  );
}

async function Scorecard({ params }: { params: Params }) {
  // The selling forecast is kept warm by the learning record job, so this does not slow the page
  // and if it is not ready within a fifth of a second the page goes ahead without it
  const [data, outlook] = await Promise.all([loadScorecardData(), Promise.race([sellingOutlook(), new Promise<null>((r) => setTimeout(() => r(null), 200))])]);
  const viewer = await userFromCookies();
  const seesOrders = viewer?.role === 'admin' || !!viewer?.access.includes('orders');
  // Orders the selling forecast expects across every event in the next 7 days; null until the forecast is ready
  const next7 = outlook ? outlook.events.reduce((n, e) => n + e.next7, 0) : null;
  const now = Date.now();
  const period = periodOf(params.period, now);
  const market = (params.market ?? '').trim();
  // A picked market narrows every number on the page to sales made there
  const category = (params.category ?? '').trim();
  const allCats = scoreEvents(data.events, data.listingsByMappingId, forMarket(data.orders, market), now, period);
  const categories = byCategory(allCats);
  // A picked category narrows the page to its events
  const all = category ? allCats.filter((r) => r.type === category) : allCats;
  const s = summarize(all);

  // Only events being scraped now; stopped events are not compared
  const listedAll = new Set(data.events.map((e) => String(e.mapping_id)));
  const listed = new Set(data.events.filter((e) => !category || (e.eventType || 'Untyped') === category).map((e) => String(e.mapping_id)));
  // Every order, whatever became of its event. Counting only events still active made each month shrink as its
  // events were played and removed, and showed a rejection rate for a fraction of the orders. A picked category
  // takes finished events too (their kind is kept in the archive), so last month is not compared short of the
  // events that have since been played.
  const kindOf = category ? await eventIndex() : null;
  const everyMarket = !kindOf ? data.orders : data.orders.filter((o) => { const e = kindOf.get(String(o.pos_event_id ?? '')); return !!e && (e.eventType || 'Untyped') === category; });
  const activeOrders = forMarket(everyMarket, market);
  const inPeriod = (o: { order_date?: string | Date | null }) => {
    const at = o.order_date ? new Date(o.order_date).getTime() : NaN;
    return at >= period.from && at < period.to;
  };
  const total = totalsIn(activeOrders, period.from, period.to);
  // This month so far meets the same days of last month (lib/scorecard compareWith), not a whole month or its last days
  // The kind of a finished event is on record only since the archive began, so with a category picked earlier
  // periods hold a fraction of their orders: no comparison is shown rather than a wrong one
  const cmp = category ? null : compareWith(period, now);
  const prev = cmp ? totalsIn(activeOrders, cmp.from, cmp.to) : null;
  const months = monthly(activeOrders, 6);
  // Six months, oldest first, for the trend line in each headline card. The month in progress is
  // scaled to where it is heading at today's pace, as the monthly chart does, so it does not read as a fall.
  const pace = (m: (typeof months)[number]) => {
    if (!m.current) return 1;
    const [y, mo] = m.key.split('-').map(Number);
    const start = easternMidnight(y, mo - 1), end = easternMidnight(y, mo);
    const done = (now - start) / (end - start);
    return done > 0.05 ? 1 / done : 1;
  };
  const trend = [...months].reverse();
  const sparks = {
    revenue: trend.map((m) => m.avgSale * (m.orders - m.failed) * pace(m)),
    orders: trend.map((m) => (m.orders - m.failed) * pace(m)),
    average: trend.map((m) => m.avgSale),
    rejected: trend.map((m) => (m.orders ? (m.failed / m.orders) * 100 : 0)),
  };
  // Like for like, whatever period is picked: this month against last month to the same day, the last 7 days against
  // the 7 before, and where the month ends at today's pace (the method that predicted past months best)
  const race = (() => {
    const DAYMS = 86_400_000, [cy, cm] = months[0].key.split('-').map(Number);
    const start = easternMidnight(cy, cm - 1), end = easternMidnight(cy, cm), before = easternMidnight(cy, cm - 2);
    const days = Math.round((end - start) / DAYMS), lastDays = Math.round((start - before) / DAYMS), elapsed = (now - start) / DAYMS, today = Math.min(days, Math.floor(elapsed) + 1);
    const cur = Array<number>(33).fill(0), old = Array<number>(33).fill(0);
    // Days are Eastern calendar days, so the 25-hour and 23-hour days of a clock change do not shift the count
    const starts = (m: number) => Array.from({ length: 34 }, (_, d) => easternMidnight(cy, m, d)), curStarts = starts(cm - 1), oldStarts = starts(cm - 2);
    const dayOf = (t: number, b: number[]) => { let d = Math.floor((t - b[1]) / DAYMS) + 1; if (t < b[d]) d--; else if (t >= b[d + 1]) d++; return d; };
    // Last month up to the same day and hour: the moment the headline cards compare with as well
    const sameTo = compareWith(periodOf(undefined, now), now)?.to ?? before + (now - start);
    const sum = { now: 0, nowMoney: 0, same: 0, sameMoney: 0, last: 0, lastMoney: 0, week: 0, weekMoney: 0, weekBefore: 0, weekBeforeMoney: 0 };
    for (const o of activeOrders) {
      const t = o.order_date ? new Date(o.order_date).getTime() : NaN, money = o.total ?? 0;
      if (o.status === 'rejected' || !(t <= now)) continue;
      if (t >= start) { cur[dayOf(t, curStarts)]++; sum.now++; sum.nowMoney += money; }
      else if (t >= before) { old[dayOf(t, oldStarts)]++; sum.last++; sum.lastMoney += money; if (t < sameTo) { sum.same++; sum.sameMoney += money; } }
      if (t >= now - 7 * DAYMS) { sum.week++; sum.weekMoney += money; } else if (t >= now - 14 * DAYMS) { sum.weekBefore++; sum.weekBeforeMoney += money; }
    }
    const scale = elapsed > 0.5 ? days / elapsed : null, total = scale ? sum.now * scale : null;
    let a = 0, b = 0;
    const rows = Array.from({ length: Math.max(days, lastDays) }, (_, i) => {
      const d = i + 1; a += cur[d]; b += old[d];
      return { day: d, now: d <= today ? a : undefined, last: d <= lastDays ? b : undefined,
        forecast: total != null && d >= today && d <= days ? (d === today ? a : Math.max(sum.now, sum.now + ((total - sum.now) * (d - elapsed)) / (days - elapsed))) : undefined };
    });
    return { rows, sum, total, totalMoney: scale ? sum.nowMoney * scale : null, today, thisMonth: months[0].label, lastMonth: months[1]?.label ?? 'Last month' };
  })();
  // Month by month for every headline number, and how many events took an order in each month
  const soldEvents = new Map<string, Set<string>>();
  for (const o of activeOrders) {
    if (o.status === 'rejected' || !o.pos_event_id || !o.order_date) continue;
    const k = monthKey(new Date(o.order_date).getTime());
    (soldEvents.get(k) ?? soldEvents.set(k, new Set()).get(k)!).add(o.pos_event_id);
  }
  const monthCharts = ([
    ['Revenue', 'money', (m) => m.avgSale * (m.orders - m.failed), true],
    ['Average order', 'money', (m) => m.avgSale, false],
    ['NLA rate', 'percent', (m) => (m.orders ? (m.failed / m.orders) * 100 : 0), false],
    ['Events that took an order', 'count', (m) => soldEvents.get(m.key)?.size ?? 0, false],
  ] as Array<[string, 'money' | 'count' | 'percent', (m: (typeof months)[number]) => number, boolean]>).map(([title, format, of, adds]) => ({
    title, format, data: trend.map((m) => ({ label: m.label.slice(0, 3), value: of(m), more: adds && m.current ? of(m) * (pace(m) - 1) : undefined, open: !adds && m.current })),
  }));
  // This period beside the one before it: where the orders came from and how far ahead they were placed
  const stamp = (o: { order_date?: string | Date | null }) => (o.order_date ? new Date(o.order_date).getTime() : NaN);
  const soldNow = activeOrders.filter(inPeriod).filter((o) => o.status !== 'rejected');
  const soldBefore = cmp ? activeOrders.filter((o) => o.status !== 'rejected' && stamp(o) >= cmp.from && stamp(o) < cmp.to) : [];
  // With one marketplace picked, the marketplace chart still shows them all, as the table under it does
  const everyNow = everyMarket.filter(inPeriod).filter((o) => o.status !== 'rejected');
  const everyBefore = cmp ? everyMarket.filter((o) => o.status !== 'rejected' && stamp(o) >= cmp.from && stamp(o) < cmp.to) : [];
  const side = <K extends string>(keyOf: (o: (typeof activeOrders)[number]) => K | null, lists = [soldNow, soldBefore]) => {
    const m = new Map<K, { now: number; before: number }>();
    for (const [list, f] of [[lists[0], 'now'], [lists[1], 'before']] as const) for (const o of list) { const k = keyOf(o); if (k != null) (m.get(k) ?? m.set(k, { now: 0, before: 0 }).get(k)!)[f]++; }
    return m;
  };
  const AHEAD = ['Under 3 days', '3–7 days', '1–2 weeks', '2–4 weeks', 'Over a month'];
  const aheadOf = (o: (typeof activeOrders)[number]) => { const d = o.occurs_at && o.order_date ? (new Date(o.occurs_at).getTime() - stamp(o)) / 86_400_000 : NaN; return !(d >= 0) ? null : AHEAD[d < 3 ? 0 : d < 7 ? 1 : d < 14 ? 2 : d < 30 ? 3 : 4]; };
  const byMarketBoth = [...side((o) => o.marketplace || 'unknown', [everyNow, everyBefore])].sort((a, b) => b[1].now + b[1].before - a[1].now - a[1].before).slice(0, 8).map(([k, v]) => ({ label: marketName(k), ...v }));
  const byAheadBoth = (() => { const m = side(aheadOf); return AHEAD.map((k) => ({ label: k, now: m.get(k)?.now ?? 0, before: m.get(k)?.before ?? 0 })); })();
  const qty = byQuantity(activeOrders.filter(inPeriod), data.listingsByQty);
  const types = byTicketType(activeOrders.filter(inPeriod), data.listingsByType);
  const markets = byMarketplace(everyMarket.filter(inPeriod));
  if (market && !markets.some((m) => m.key === market)) markets.push({ key: market, orders: 0, failed: 0, revenue: 0, orderShare: 0 });
  const thisMonth = months[0].key;

  const view: ScoreView = (VIEWS as string[]).includes(params.view ?? '') ? (params.view as ScoreView) : 'all';
  const sort: ScoreSort = (SORTS as string[]).includes(params.sort ?? '') ? (params.sort as ScoreSort) : 'sales';
  const q = (params.q ?? '').trim();
  const age = AGES.some((a) => a.key === params.age) ? params.age! : '';
  const perPage = SIZES_PER_PAGE.includes(Number(params.size)) ? Number(params.size) : 50;
  // A link that filters or sorts the event table lands on the Events tab, whatever tab it is on
  const listOpen = !!(params.view || params.sort || params.q || params.age || params.page || params.size);
  const tab: Tab = TABS.some(([k]) => k === params.tab) && (params.tab !== 'nla' || seesOrders) ? (params.tab as Tab) : listOpen ? 'events' : 'overview';
  const toTable = (c: Partial<Params>) => !('tab' in c) && !!(c.view || c.sort || c.q || c.age || c.page);
  const href = (c: Partial<Params>) => {
    const next: Params = { period: period.key === monthKey(now) ? undefined : period.key, view: view === 'all' ? undefined : view, sort: sort === 'sales' ? undefined : sort, q: q || undefined, market: market || undefined, age: age || undefined, category: category || undefined, size: perPage === 50 ? undefined : String(perPage), tab: toTable(c) ? 'events' : tab === 'overview' ? undefined : tab, ...c };
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
    return qs ? `/dashboard/scorecard?${qs}` : '/dashboard/scorecard';
  };

  const beforeAge = filterRows(all, { view, q });
  const rows = sortRows(beforeAge.filter((r) => inAge(r, age)), sort);
  const pages = Math.max(1, Math.ceil(rows.length / perPage));
  const page = Math.min(pages, Math.max(1, Number(params.page) || 1));
  const shown = rows.slice((page - 1) * perPage, page * perPage);

  const topSellers = sortRows(all.filter((r) => r.orders > 0), 'sales').slice(0, 8);
  const mostFailed = sortRows(all.filter((r) => r.failed > 0), 'failed').slice(0, 8);
  const neverSold = all.filter((r) => r.status === 'dead' && r.daysOut != null && r.daysOut <= 30).sort((a, b) => (a.daysOut ?? 0) - (b.daysOut ?? 0)).slice(0, 8);
  const newSelling = all.filter((r) => r.isNew && r.orders > 0);
  const stockOf = (r: ScoreRow) => { const s = data.stock.get(r.mappingId); return stockChange(s?.first, s?.last); };
  const listed9 = data.listingStatus ? marketListing(data.listingStatus, category ? listed : listedAll) : [];
  const lead = byLeadTime(all, activeOrders.filter(inPeriod));
  const leadMax = Math.max(1, ...lead.map((b) => Math.max(b.saleShare, b.listingShare)));
  const marketsCompared = compareMarkets(everyMarket.filter(inPeriod), new Map(data.events.map((e) => [String(e.mapping_id), e.eventType || 'Untyped'])));
  const health = (Object.keys(STATUS) as ScoreStatus[]).map((k) => ({ key: k, n: all.filter((r) => r.status === k).length }));
  const good = total.orders - total.failed;
  // Of every order sold in the period, not only those on events still listed
  const share = (n: number) => (good ? (n / good) * 100 : 0);
  const prevGood = prev ? prev.orders - prev.failed : 0;
  const syncedHoursAgo = data.ordersSyncedAt ? (now - data.ordersSyncedAt) / 3_600_000 : null;
  const stale = !data.live;
  // Every order in the period, whatever its event, split by where the event stands: this is what reconciles with the main dashboard
  const periodAll = forMarket(data.orders, market).filter(inPeriod);
  // Where each order's event stands now. Stopped events whose date has passed were played; the rest were stopped early.
  // For events not in the portal, the order's own event date tells the same.
  const passed = (o: { pos_event_id?: string | null; occurs_at?: string | Date | null }) => {
    const k = String(o.pos_event_id ?? '');
    const at = data.stopped.has(k) ? data.stopped.get(k) : o.occurs_at ? new Date(o.occurs_at).getTime() : null;
    return at != null && at < now;
  };
  // Sold, but something went wrong getting the tickets to the buyer. Not a failed sale (only a rejection is), so shown beside it.
  const troubled = periodAll.filter((o) => ['delivery_problem', 'retransfer_required', 'problem'].includes(o.status ?? '')).length;
  const groups = { played: [] as typeof periodAll, stoppedEarly: [] as typeof periodAll, elsewherePlayed: [] as typeof periodAll, elsewhereUpcoming: [] as typeof periodAll };
  for (const o of periodAll) {
    const k = String(o.pos_event_id ?? '');
    if (listedAll.has(k)) continue;
    if (data.stopped.has(k)) (passed(o) ? groups.played : groups.stoppedEarly).push(o);
    else (passed(o) ? groups.elsewherePlayed : groups.elsewhereUpcoming).push(o);
  }
  const evs = (os: typeof periodAll) => `${num(new Set(os.map((o) => o.pos_event_id)).size)} events`;


  // One sentence per group, saying what the group shows this period
  const topMarket = [...marketsCompared].sort((a, b) => b.sales - a.sales)[0];
  const redMarkets = marketsCompared.filter((m) => m.sales + m.failed > 0 && marketRejectsTooMany(m)).length;
  // The month in progress against the same days of the month before, whatever period is picked: for the month chart
  const mtd = compareWith(periodOf(undefined, now), now);
  const mtdBefore = mtd ? totalsIn(activeOrders, mtd.from, mtd.to) : null;
  const mtdGood = months[0].orders - months[0].failed, mtdBeforeGood = mtdBefore ? mtdBefore.orders - mtdBefore.failed : 0;
  const compareLabel = cmp?.label ?? null;

  // Money first: what the period brought in, and what the rejected orders were worth
  const revenue = total.avgSale * good;
  const rejectedValue = activeOrders.filter(inPeriod).filter((o) => o.status === 'rejected').reduce((a, o) => a + (o.total ?? 0), 0);
  // Where more could be earned, each one a number someone can act on
  const stoppedSelling = [...groups.stoppedEarly, ...groups.elsewhereUpcoming].filter((o) => o.status !== 'rejected');
  const stoppedRevenue = stoppedSelling.reduce((a, o) => a + (o.total ?? 0), 0);
  const allListings = categories.reduce((a, c) => a + c.listings, 0);
  // A kind of event with under 2% of listings is too small to steer by
  const kinds = categories.filter((c) => c.listings > 0 && c.listings >= allListings * 0.02);
  const bestKind = [...kinds].sort((a, b) => b.perListing - a.perListing)[0];
  const biggestKind = [...kinds].sort((a, b) => b.listings - a.listings)[0];
  const cents = (n: number) => `$${n.toFixed(2)}`;
  // Profit: only on orders whose ticket cost was found among the purchases, and the page says how many that is
  const periodOrders = activeOrders.filter(inPeriod);
  const profit = profitOf(periodOrders);
  const prevProfit = prev ? profitOf(activeOrders.filter((o) => { const t = o.order_date ? new Date(o.order_date).getTime() : NaN; return t >= cmp!.from && t < cmp!.to; })) : null;
  const costTo = data.purchasesTo ? new Date(data.purchasesTo).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : null;
  const marginBy = new Map(marketsCompared.map((m) => [m.key, profitOf(periodOrders.filter((o) => (o.marketplace || 'unknown') === m.key))]));
  const typicalOrder = medianOrder(periodOrders);
  const carried = concentration(periodOrders);
  const times = buyingTimes(periodOrders);
  const peak = busiestHours(times.hours);
  // An event far from its date is quiet by nature: only the ones close to their date and still without an order call for action
  const SOON_DAYS = 30;
  const deadSoon = all.filter((r) => r.status === 'dead' && r.daysOut != null && r.daysOut <= SOON_DAYS).sort((a, b) => (a.daysOut ?? 0) - (b.daysOut ?? 0));
  const deadFar = s.dead - deadSoon.length;
  const finalWeek = lead.filter((b) => b.key === '0-3' || b.key === '3-7').reduce((n, b) => n + b.saleShare, 0);
  // Marketplaces where next to nothing of ours is up: a connection that is off, not a few failed listings
  const offMarkets = listed9.filter((m) => m.total > 0 && m.notSynced / m.total >= 0.95);
  const showProfit = profit.known >= MIN_MARGIN_ORDERS;
  const showMargin = [...marginBy.values()].some((g) => g.known >= MIN_MARGIN_ORDERS);
  const showSeats = marketsCompared.some((m) => m.pricePosition != null && (m.pricePosition < 40 || m.pricePosition > 60));
  // The month in progress is projected only once enough of it has passed; before that a projection is noise
  const [monthY, monthM] = months[0].key.split('-').map(Number);
  const monthDays = Math.floor((now - easternMidnight(monthY, monthM - 1)) / 86_400_000) + 1;
  const monthYoung = monthDays <= 3;
  const monthName = new Date(Date.UTC(monthY, monthM - 1, 15)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
  // The full event list is long: folded until someone searches, sorts, filters or pages it
  const leastLive = [...listed9].filter((m) => m.total > 0).sort((a, b) => b.notSynced - a.notSynced)[0];

  // What needs a decision, in plain words: one row each, opening the list behind it
  const todo: Todo[] = [
    deadSoon.length > 0 && { n: num(deadSoon.length), red: true, title: `events are not selling and take place within ${SOON_DAYS} days`,
      why: `Listed ${EXCLUDE_DAYS} days or more without one order.`, action: 'Reprice or remove them', href: `${href({ view: 'exclude', sort: 'soonest', page: undefined })}#all-events` },
    !category && stoppedSelling.length > 0 && { n: moneyShort(stoppedRevenue), title: `sold this period by ${evs(stoppedSelling)} we no longer list`,
      why: 'They sold, they have not taken place yet, and they are switched off.', action: 'Switch the good ones back on', href: `${href({ tab: 'events' })}#every-event` },
    offMarkets.length > 0
      ? { n: num(offMarkets.length), red: true, title: `${offMarkets.length === 1 ? 'marketplace has' : 'marketplaces have'} none of our listings`,
          why: `${offMarkets.map((m) => marketName(m.key)).join(', ')}: nothing is on sale there, so nothing can sell there.`, action: 'Check the connection in Automatiq', href: `${href({ tab: 'events' })}#listed` }
      : leastLive && leastLive.notSynced / leastLive.total >= 0.05 && { n: num(leastLive.notSynced), title: `listings are not on sale on ${marketName(leastLive.key)}`,
          why: `That is ${pct((leastLive.notSynced / leastLive.total) * 100)} of our listings.`, action: 'Check this connection in Automatiq', href: `${href({ tab: 'events' })}#listed` },
    !category && bestKind && { n: cents(bestKind.perListing), title: `a listing: ${bestKind.key} events earn the most`,
      why: biggestKind && biggestKind.key !== bestKind.key ? `${biggestKind.key}, our biggest kind, earns ${cents(biggestKind.perListing)} a listing.` : 'More than any other kind of event we list.', action: `Add more ${bestKind.key} events`, href: `${href({ tab: 'orders' })}#kinds` },
  ].filter((t): t is Todo => !!t);
  return (
    <div className="w-full min-w-0">
      <div className="w-full space-y-5">
        {/* Header */}
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center" aria-hidden>
                <Trophy className="w-5 h-5" />
              </span>
              <div>
                <h1 className="text-xl font-semibold tracking-tight text-slate-900">Event Scorecard</h1>
                <p className="text-sm text-slate-500">{num(s.events)} active events · {period.label}{category && <> · <span className="font-medium text-violet-700">{category}</span></>}{market && <> · sold on <span className="capitalize font-medium text-indigo-700">{market}</span></>}</p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium ring-1 ${stale ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-white text-slate-600 ring-slate-200'}`}>
              <span className="relative flex w-2 h-2" aria-hidden>
                {!stale && <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" />}
                <span className={`relative inline-flex w-2 h-2 rounded-full ${stale ? 'bg-amber-500' : 'bg-emerald-500'}`} />
              </span>
              {data.live ? 'Live from Automatiq' : `Automatiq unreachable · stored copy${syncedHoursAgo == null ? '' : ` from ${syncedHoursAgo < 1 ? 'the last hour' : `${Math.round(syncedHoursAgo)}h ago`}`}`}
            </span>
            <a href={`/dashboard/scorecard/export${href({}).replace('/dashboard/scorecard', '')}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 shadow-sm">
              <Download className="w-4 h-4" aria-hidden /> Export
            </a>
          </div>
        </header>

        {/* Filters: stay in view while scrolling */}
        <div className="md:sticky md:top-0 z-30 -mx-1 px-1 pt-1 pb-3 bg-gradient-to-b from-slate-50 via-slate-50/95 to-slate-50/0 backdrop-blur-[2px]">
          <div className="bg-white/90 backdrop-blur-md rounded-2xl ring-1 ring-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.12)]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
              <nav aria-label="Period" className="flex gap-0.5 rounded-xl bg-slate-100/80 p-0.5 overflow-x-auto max-w-full [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {([[thisMonth, 'This month'], ['7d', '7 days'], ['30d', '30 days'], ['3m', '3 months'], ['6m', '6 months'], ['all', 'All time']] as const).map(([k, label]) => {
                  const on = period.key === k;
                  return (
                    <Link key={k} href={href({ period: k === thisMonth ? undefined : k, page: undefined })} aria-current={on ? 'page' : undefined}
                      className={`shrink-0 px-3 py-1.5 text-[13px] rounded-[10px] whitespace-nowrap transition-all ${on ? 'bg-white text-slate-900 font-semibold shadow-sm ring-1 ring-slate-200/70' : 'text-slate-500 hover:text-slate-900'}`}>
                      {label}
                    </Link>
                  );
                })}
              </nav>
              <div className="flex items-center gap-2">
                <FilterMenu label="Marketplace" icon={<Store className="w-3.5 h-3.5" />} selected={market} tone="indigo" capitalize
                  options={[
                    { key: '', label: 'All marketplaces', href: href({ market: undefined, page: undefined }), count: markets.reduce((n, m) => n + m.orders, 0), hint: 'orders' },
                    ...markets.map((m) => ({ key: m.key, label: marketName(m.key), href: href({ market: m.key, page: undefined }), count: m.orders, share: m.orderShare, hint: `${pct(m.orderShare)} of orders` })),
                  ]} />
                <FilterMenu label="Category" icon={<LayoutGrid className="w-3.5 h-3.5" />} selected={category} tone="violet"
                  options={[
                    { key: '', label: 'All categories', href: href({ category: undefined, page: undefined }), count: allCats.length, hint: 'events' },
                    ...categories.map((c) => ({ key: c.key, label: c.key, href: href({ category: c.key, page: undefined }), count: c.events, share: c.share, hint: `${pct(c.share)} of orders · ${pct(c.hitRate)} sold` })),
                  ]} />
              </div>
              {(() => {
                const active = [
                  age && { k: 'age', label: <><CalendarClock className="w-3 h-3" aria-hidden />{AGES.find((a) => a.key === age)?.label}</>, cls: 'bg-sky-50 text-sky-700 ring-sky-200', clear: { age: undefined } },
                  view !== 'all' && { k: 'view', label: VIEW_LABEL[view], cls: 'bg-slate-100 text-slate-700 ring-slate-200', clear: { view: undefined } },
                  q && { k: 'q', label: <><Search className="w-3 h-3" aria-hidden />&ldquo;{q}&rdquo;</>, cls: 'bg-slate-100 text-slate-700 ring-slate-200', clear: { q: undefined } },
                ].filter(Boolean) as Array<{ k: string; label: React.ReactNode; cls: string; clear: Partial<Params> }>;
                if (!active.length && !market && !category) return <p className="text-xs text-slate-400 ml-auto hidden md:block">No filters: everything is shown</p>;
                return (
                  <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                    {active.map((f) => (
                      <Link key={f.k} href={href({ ...f.clear, page: undefined })} title="Remove filter"
                        className={`group inline-flex items-center gap-1 pl-2 pr-1.5 py-1 text-xs font-medium rounded-full ring-1 ring-inset transition hover:brightness-95 ${f.cls}`}>
                        {f.label}<X className="w-3 h-3 opacity-50 group-hover:opacity-100" aria-hidden />
                      </Link>
                    ))}
                    <Link href={href({ market: undefined, category: undefined, age: undefined, view: undefined, q: undefined, page: undefined })}
                      className="text-xs font-medium text-slate-500 hover:text-slate-900 px-1.5">Clear all</Link>
                  </div>
                );
              })()}
            </div>
            <nav aria-label="Scorecard sections" className="flex items-center gap-1 px-3 border-t border-slate-100 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {TABS.filter(([k]) => k !== 'nla' || seesOrders).map(([k, label]) => (
                <Link key={k} href={href({ tab: k === 'overview' ? undefined : k, view: undefined, sort: undefined, q: undefined, age: undefined, page: undefined })} aria-current={tab === k ? 'page' : undefined}
                  className={`relative px-3 py-2.5 text-sm font-medium whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-md ${tab === k ? 'text-indigo-700 after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-indigo-600' : 'text-slate-500 hover:text-slate-900'}`}>{label}</Link>
              ))}
            </nav>
          </div>
          {market && (
            <p className="mt-2 px-1 text-xs text-indigo-800">
              Only orders from <span className="font-semibold">{marketName(market)}</span>. &ldquo;Never sold&rdquo; here means no order from that marketplace.
            </p>
          )}
        </div>


        {/* What the period brought in: a strip of tiles, each opening the tab behind its number */}
        <OpenFoldOnHash key={tab} />
        {tab === 'overview' && (
          <>
        <section id="results" aria-label="Results" className={`scroll-mt-32 rounded-2xl overflow-hidden bg-slate-200 ring-1 ring-slate-200 grid grid-cols-2 ${showProfit ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-px`}>
          <Kpi hero icon={<DollarSign className="w-4 h-4" />} tone="text-emerald-600 bg-emerald-50" label="Revenue" value={moneyShort(revenue)} exact={money(revenue)} spark={sparks.revenue}
            delta={prev ? change(revenue, prev.avgSale * prevGood) : null} compare={compareLabel}
            note="" href={href({ tab: 'orders' })} />
          {showProfit && (
            <Kpi hero icon={<DollarSign className="w-4 h-4" />} tone="text-emerald-600 bg-emerald-50" label="Profit after ticket cost" value={moneyShort(profit.profit)} exact={money(profit.profit)}
              delta={profit.known && prevProfit?.known && prevProfit.margin != null && profit.margin != null ? profit.margin - prevProfit.margin : null} points compare={compareLabel ? `margin ${compareLabel}` : null}
              red={profit.known > 0 && profit.profit < 0}
              note={`${(profit.margin ?? 0).toFixed(1)}% margin · ticket cost known for ${num(profit.known)} of ${num(profit.sold)} orders`}
            noteTitle={`On the orders with a known cost: ${money(profit.revenue)} sold, ${money(profit.cost)} paid for the tickets. Orders without a known cost are left out. Marketplace fees are not subtracted.`} />
          )}
          <Kpi hero icon={<TrendingUp className="w-4 h-4" />} tone="text-emerald-600 bg-emerald-50" label="Orders sold" value={num(good)} spark={sparks.orders}
            delta={prev ? change(good, prevGood) : null} compare={compareLabel}
            note="" href={href({ tab: 'orders' })} />
          <Kpi hero icon={<Tag className="w-4 h-4" />} tone="text-sky-600 bg-sky-50" label="Average order" value={good ? money(total.avgSale) : '—'} spark={sparks.average}
            delta={prev ? change(total.avgSale, prev.avgSale) : null} compare={compareLabel}
            note={typicalOrder != null && total.avgSale > typicalOrder * 1.3 ? `half of orders are under ${money(typicalOrder)}: a few large ones lift the average` : ''} href={href({ tab: 'orders' })} />
          <Kpi hero icon={<XCircle className="w-4 h-4" />} tone="text-rose-600 bg-rose-50" label="NLA orders" value={`${total.failRate.toFixed(1)}%`} spark={sparks.rejected} lowerIsBetterSpark
            delta={prev && prev.orders ? total.failRate - prev.failRate : null} points lowerIsBetter compare={compareLabel}
            note={`${num(total.failed)} of ${num(total.orders)} orders, worth ${money(rejectedValue)}${troubled ? ` · ${num(troubled)} delivery problems` : ''}`} red={tooManyRejected(total.failRate)} href={seesOrders ? href({ tab: 'nla' }) : undefined}
            noteTitle="NLA: an order we could not fill because the seats were gone. The marketplaces call it a dropped order and charge the seller for it." />
        </section>
        {!showProfit && good > 0 && (
          <p className="-mt-2 text-xs text-slate-500">
            Profit is not shown for this period: {profit.known ? `the ticket cost is known for only ${num(profit.known)} of ${num(profit.sold)} orders` : 'no ticket cost is on record for these orders'}{costTo ? ` (purchases are recorded up to ${costTo})` : ''}.
          </p>
        )}
        {period.key === thisMonth && monthYoung && (
          <p className="-mt-2 text-xs text-slate-500">
            {monthName} is {monthDays} {monthDays === 1 ? 'day' : 'days'} old, so these numbers are still small. <Link href={href({ period: '30d', page: undefined })} className="font-medium text-indigo-700 hover:underline">See the last 30 days</Link>
          </p>
        )}

        {/* What needs a decision, most urgent first: the other tabs are the detail behind these */}
        <Suspense fallback={<TodoList items={todo} />}><Decisions items={todo} seesOrders={seesOrders} nlaHref={href({ tab: 'nla' })} priceHref={`${href({ tab: 'orders' })}#price`} /></Suspense>

        {category ? (
          <p className="text-sm text-slate-600 bg-amber-50 ring-1 ring-amber-200 rounded-xl px-4 py-3">Comparisons with earlier months are hidden while a category is picked: the kind of an event that has already been played is on record only for recent weeks, so earlier months would show a fraction of their {category} orders. <Link href={href({ category: undefined, page: undefined })} className="font-medium text-indigo-700 hover:underline">Show all categories</Link></p>
        ) : (
        <section aria-label="Like for like" className="bg-white rounded-2xl ring-1 ring-slate-200/80 p-4 sm:p-5">
          <h2 className="text-lg font-semibold tracking-tight text-slate-950">Are we ahead of last month?</h2>
          <p className="text-xs text-slate-500 mt-0.5">{race.thisMonth} against {race.lastMonth}, both counted up to day {race.today}. Always about today, whatever period is picked above.</p>
          <div className="mt-4 grid gap-6 lg:grid-cols-3 [&>div]:min-w-0">
            <div className="lg:col-span-2"><MonthRace data={race.rows} thisMonth={race.thisMonth} lastMonth={race.lastMonth} /></div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-4 content-start">
              {([
                ['This month so far', race.sum.now, race.sum.nowMoney, race.sum.same, `${race.lastMonth} had ${num(race.sum.same)} by the same day`],
                ['Last 7 days', race.sum.week, race.sum.weekMoney, race.sum.weekBefore, `the 7 days before had ${num(race.sum.weekBefore)}`],
                ...(race.total != null ? [['Expected by month end', Math.round(race.total), race.totalMoney ?? 0, race.sum.last, `${race.lastMonth} ended on ${num(race.sum.last)}. This is today's pace carried to the end of the month: a rough guide in the first ten days (in past months it was off by 20% to 45%), within about 10% by day 20`] as const] : []),
                ...(next7 != null && !market ? [['Expected in the next 7 days', Math.round(next7), null, race.sum.week, `From how each event is selling now. The last 7 days had ${num(race.sum.week)}. Tested on one past week, this forecast came within 11%.`] as const] : []),
              ] as ReadonlyArray<readonly [string, number, number | null, number, string]>).map(([label, value, cash, base, note]) => {
                const d = base ? Math.round(((value - base) / base) * 100) : null;
                return (
                  <div key={label} className="border-l-2 border-slate-200 pl-3">
                    <dt className="text-xs text-slate-500">{label}</dt>
                    <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                      <span className="text-2xl font-semibold tracking-tight tabular-nums text-slate-950">{num(value)}</span>
                      <span className="text-sm text-slate-500">orders{cash != null && <> · {moneyShort(cash)}</>}</span>
                      {d != null && <span className={`text-xs font-medium px-1.5 py-0.5 rounded-md ${d >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{d >= 0 ? '+' : '−'}{Math.abs(d)}%</span>}
                    </dd>
                    <dd className="text-xs text-slate-500 mt-0.5">{note}</dd>
                  </div>);
              })}
            </dl>
          </div>
        </section>
        )}
        <Fold id="trend" title="Month by month" hint={monthYoung ? `${monthName} has only just started: too early to compare it with last month` : mtd && mtdBeforeGood ? `${monthName} so far: ${num(mtdGood)} orders, against ${num(mtdBeforeGood)} in the same days of last month (${mtd.label.slice(3)})` : 'Month by month, and how the events we list today are doing'}>
          <Card className="lg:col-span-3 2xl:col-span-2" title="Orders by month" icon={<TrendingUp className="w-4 h-4" />} subtitle="Every order placed in each month. Click a month to see only that month.">
            <MonthChart months={[...months].reverse()} picked={period.key} now={now} sameDays={mtd && mtdBeforeGood && !monthYoung ? { d: change(mtdGood, mtdBeforeGood), label: mtd.label.slice(3) } : null} href={(k) => href({ period: k === thisMonth ? undefined : k, page: undefined })} />
          </Card>
        {!category && (
        <section aria-label="Month by month" className="bg-white rounded-2xl ring-1 ring-slate-200/80 p-4 sm:p-5">
          <h2 className="text-sm font-semibold text-slate-900">The other numbers, month by month</h2>
          <p className="text-xs text-slate-500 mt-0.5">Pick a number to see its last six months. A pale bar is not final: this month is not over.</p>
          <div className="mt-3"><MonthSwitch charts={monthCharts} /></div>
        </section>
        )}
        </Fold>
          </>
        )}

        {tab === 'nla' && (
          <>
        <TabHead title="Why do orders end as NLA?" hint={`In ${period.label}: ${num(total.failed)} of ${num(total.orders)} orders ended as NLA. Everything below covers the last 12 weeks, so there are enough orders to compare.`} />
        <Suspense fallback={null}><AiOutlook bare orders events={false} /></Suspense>
        {mostFailed.length > 0 && (
            <Board title="Events with the most NLA orders" subtitle="Orders we could not fill: the seats were gone" more={href({ view: 'failed', sort: 'failed', page: undefined })}
              empty="No NLA orders." rows={mostFailed} barCls="bg-rose-500"
              line={(r) => `${r.failed} of ${r.orders + r.failed} orders ended as NLA`}
              value={(r) => <span className="text-rose-600">{r.failed} NLA</span>}
              bar={(r) => r.failed / (mostFailed[0]?.failed || 1)} />
        )}
          </>
        )}

        {tab === 'orders' && (
          <>
        <TabHead title="What brings orders?" hint={topMarket ? `${marketName(topMarket.key)} brings ${pct(topMarket.share)} of orders · ${redMarkets ? `${redMarkets} with NLA above 1%` : 'none with NLA above 1%'}` : 'Orders and rejections on each one'} />
        <Suspense fallback={null}><AiOutlook bare orders={false} /></Suspense>
        {/* Markets side by side: what each one buys */}
        {cmp && soldBefore.length > 0 && (
          <section aria-label="This period against the one before" className="bg-white rounded-2xl ring-1 ring-slate-200/80 p-4 sm:p-5">
            <h2 className="text-sm font-semibold text-slate-900">Where orders came from, against the period before</h2>
            <p className="text-xs text-slate-500 mt-0.5">{num(soldNow.length)} orders in this period, {num(soldBefore.length)} in the one it is compared with ({cmp.label.replace(/^vs /, '')}). Hover a bar for the change.</p>
            <div className="mt-4 grid gap-8 lg:grid-cols-2 [&>div]:min-w-0">
              <div><h3 className="text-xs font-medium text-slate-600">By marketplace</h3><CompareBars data={byMarketBoth} now="This period" before="The period before" /></div>
              <div><h3 className="text-xs font-medium text-slate-600">By how far ahead of the event the order came</h3><CompareBars data={byAheadBoth} now="This period" before="The period before" /></div>
            </div>
          </section>
        )}
        <section id="marketplaces" aria-label="Markets compared" className="scroll-mt-32 bg-white rounded-2xl ring-1 ring-slate-200/80 overflow-hidden">
          <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"><Store className="w-4 h-4 text-slate-400" aria-hidden />Marketplaces side by side</h2>
            <p className="text-xs text-slate-500">For each marketplace: how much it sells, the size of an order, how often an order ends as NLA, and whether it takes our cheap or our expensive seats · {period.label}{category && ` · ${category}`}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <caption className="sr-only">Each marketplace: orders sold, average order, NLA rate, and which seats it takes</caption>
              <thead className="border-y border-slate-100">
                <tr className="text-left text-[11px] uppercase tracking-wide font-medium text-slate-500 bg-slate-50/70">
                  <th scope="col" title="The marketplace the order came through" className="px-4 py-2">Market</th>
                  <th scope="col" title="Orders sold there in this period" className="px-4 py-2 text-right">Orders sold</th>
                  <th scope="col" title="Revenue divided by the number of orders sold" className="px-4 py-2 text-right whitespace-nowrap">Average order</th>
                  {showMargin && <th scope="col" title="Profit after ticket cost, as a share of what the buyer paid, on the orders whose ticket cost is known. The small number is how many orders that is. Marketplace fees not included." className="px-4 py-2 text-right whitespace-nowrap">Margin</th>}
                  <th scope="col" title="Orders we had to reject: their share of that marketplace's orders, then how many. Red when above 1%." className="px-4 py-2 text-right whitespace-nowrap">NLA</th>
                  {showSeats && <th scope="col" className="px-4 py-2 whitespace-nowrap min-w-[11rem]" title="Where its sales sit among all sales of the same events: left = our cheapest seats, right = our dearest">Seats it takes</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {marketsCompared.map((m) => {
                  const on = market === m.key, lead = !market && m.key === topMarket?.key && m.sales > 0;
                  return (
                    <tr key={m.key} className={on || lead ? 'bg-indigo-50/60' : 'hover:bg-slate-50/70'}>
                      <th scope="row" className={`px-4 py-2.5 text-left whitespace-nowrap ${lead ? 'shadow-[inset_3px_0_0_#1f47db]' : ''}`}>
                        <Link href={href({ market: on ? undefined : m.key, page: undefined })} aria-current={on ? 'page' : undefined}
                          className={`font-medium ${on ? 'text-indigo-700' : 'text-slate-800 hover:text-indigo-700'}`}>{marketName(m.key)}</Link>
                        {lead && <span className="ml-2 text-[11px] font-medium text-indigo-700">most orders</span>}
                      </th>
                      <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap min-w-[9rem]">
                        <span className="font-semibold text-slate-900">{num(m.sales)}</span><span className="text-xs text-slate-400"> · {pct(m.share)}</span>
                        <span className="mt-1 block h-1 rounded-full bg-slate-100 overflow-hidden" aria-hidden><span className="block h-full rounded-full bg-indigo-500" style={{ width: `${Math.max(m.share ? 2 : 0, m.share)}%` }} /></span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-900">{m.sales ? money(m.avgSale) : '—'}</td>
                      {showMargin && <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                        {(() => { const g = marginBy.get(m.key); return g && g.known >= MIN_MARGIN_ORDERS && g.margin != null
                          ? <><span className={g.margin < 0 ? 'text-rose-700 font-semibold' : 'text-slate-900'}>{g.margin.toFixed(1)}%</span><span className="text-xs text-slate-400"> · {num(g.known)}</span></>
                          : <span className="text-slate-300" title={g?.known ? `Ticket cost is known for only ${g.known} of its orders: too few for a margin` : 'No ticket cost on record for its orders'}>—</span>; })()}
                      </td>}
                      <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                        {m.sales + m.failed ? (
                          <>
                            <span className={marketRejectsTooMany(m) ? 'text-rose-700 font-semibold' : 'text-slate-900'}>{m.failRate.toFixed(1)}%</span>
                            <span className="text-xs text-slate-400"> · {num(m.failed)}</span>
                          </>
                        ) : '—'}
                      </td>
                      {showSeats && <td className="px-4 py-2.5">
                        {m.pricePosition == null ? <span className="text-xs text-slate-300">too few sales</span> : (
                          <div className="flex items-center gap-2">
                            <div className="relative flex-1 h-1.5 rounded-full bg-gradient-to-r from-amber-200 via-slate-200 to-emerald-200" aria-hidden>
                              <span className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full ring-2 ring-white bg-slate-800" style={{ left: `${m.pricePosition}%` }} />
                              <span className="absolute left-1/2 -top-0.5 w-px h-2.5 bg-slate-400/60" />
                            </div>
                            <span className={`w-16 text-[11px] whitespace-nowrap ${m.pricePosition < 40 ? 'text-amber-700 font-medium' : m.pricePosition > 60 ? 'text-emerald-700 font-medium' : 'text-slate-500'}`}>
                              {m.pricePosition < 40 ? 'cheapest' : m.pricePosition > 60 ? 'dearest' : 'typical'}
                            </span>
                          </div>
                        )}
                      </td>}
                    </tr>
                  );
                })}
                {marketsCompared.length === 0 && <tr><td colSpan={6}><Empty>No sales in this period.</Empty></td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <Fold id="sells" title="More breakdowns" hint="By kind of event, days before the event, day of the week, order size and ticket type">
        {/* By category */}
        <section id="kinds" aria-label="By category" className="bg-white rounded-2xl ring-1 ring-slate-200/80 overflow-hidden">
          <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5"><LayoutGrid className="w-4 h-4 text-slate-400" aria-hidden />Which kinds of events sell</h2>
            <p className="text-xs text-slate-500">What each kind brings in, and what one listing of it earns · {period.label}{market && ` · ${marketName(market)}`}. Click one to focus the page.</p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <caption className="sr-only">Orders and earnings by kind of event</caption>
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide font-medium text-slate-500 bg-slate-50/70">
                  <th scope="col" title="The kind of event" className="px-4 py-2">Category</th>
                  <th scope="col" title="Orders sold for this kind of event, divided by the orders sold on events we list now. Orders on events that have finished or were stopped are not in this table." className="hidden sm:table-cell px-4 py-2 w-1/4">Share of orders</th>
                  <th scope="col" title="Orders sold" className="px-4 py-2 text-right">Orders sold</th>
                  <th scope="col" title="Active events of this kind with at least one order" className="px-4 py-2 text-right whitespace-nowrap">Events with an order</th>
                  <th scope="col" title="Revenue divided by the number of orders sold" className="hidden md:table-cell px-4 py-2 text-right whitespace-nowrap">Average order</th>
                  <th scope="col" title="Revenue in the period divided by the listings we carry for this kind. Higher means each listing earns more: add more of these." className="px-4 py-2 text-right whitespace-nowrap">Earned per listing</th>
                  <th scope="col" title="Share of this kind's orders that we had to reject" className="hidden md:table-cell px-4 py-2 text-right whitespace-nowrap">NLA</th>
                  <th scope="col" title="Events listed 14 days or more without a single order" className="px-4 py-2 text-right whitespace-nowrap">Not selling 14+ days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {categories.map((c) => {
                  const on = category === c.key;
                  return (
                    <tr key={c.key} className={on ? 'bg-violet-50/60' : 'hover:bg-slate-50/70'}>
                      <th scope="row" className="px-4 py-2.5 text-left font-medium whitespace-nowrap">
                        <Link href={href({ category: on ? undefined : c.key, page: undefined })} aria-current={on ? 'page' : undefined}
                          className={on ? 'text-violet-700' : 'text-slate-800 hover:text-violet-700'}>{c.key}</Link>
                        <span className="ml-1.5 text-xs font-normal text-slate-400">{num(c.events)} events</span>
                      </th>
                      <td className="hidden sm:table-cell px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
                            <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500" style={{ width: `${Math.max(c.share ? 2 : 0, c.share)}%` }} />
                          </div>
                          <span className="w-10 text-right text-xs tabular-nums text-slate-700">{pct(c.share)}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-slate-900">{c.orders ? num(c.orders) : <span className="text-slate-300 font-normal">0</span>}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                        <span className="text-slate-900">{num(c.sold)}</span><span className="text-xs text-slate-400"> · {pct(c.hitRate)}</span>
                      </td>
                      <td className="hidden md:table-cell px-4 py-2.5 text-right tabular-nums text-slate-700">{c.orders ? money(c.avgSale) : '—'}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums whitespace-nowrap ${bestKind?.key === c.key ? 'text-emerald-700 font-semibold' : 'text-slate-700'}`}>
                        {c.listings ? cents(c.perListing) : '—'}<span className="text-xs font-normal text-slate-400"> · {num(c.listings)} listings</span>
                      </td>
                      <td className={`hidden md:table-cell px-4 py-2.5 text-right tabular-nums ${tooManyRejected(c.failRate) ? 'text-rose-700 font-semibold' : 'text-slate-700'}`}>{c.orders + c.failed ? `${c.failRate.toFixed(1)}%` : '—'}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                        {c.dead ? <Link href={href({ category: c.key, view: 'exclude', page: undefined })} className="text-rose-700 font-medium hover:underline">{num(c.dead)}</Link> : <span className="text-slate-300">0</span>}
                        {c.fresh > 0 && <span className="text-xs text-sky-700"> +{num(c.fresh)} new</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* When sales happen, against where the inventory sits */}
        <section aria-label="When sales happen" className="bg-white rounded-2xl ring-1 ring-slate-200/80 overflow-hidden">
          <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">How close to the event do tickets sell?</h2>
            <p className="text-xs text-slate-500">How long before the event buyers buy, next to where our listings sit today · {period.label}{market && ` · ${marketName(market)}`}{category && ` · ${category}`}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <caption className="sr-only">Sales by days before the event, against the share of listings on events that far away</caption>
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide font-medium text-slate-500 bg-slate-50/70">
                  <th scope="col" title="How many days before the event the order was placed" className="px-4 py-2">Time to event</th>
                  <th scope="col" title="Green: share of orders placed this far ahead. Grey: share of our listings sitting this far ahead." className="px-4 py-2 w-1/3">Share of orders vs share of listings</th>
                  <th scope="col" title="Orders placed this far ahead" className="px-4 py-2 text-right">Orders sold</th>
                  <th scope="col" title="Revenue from orders placed this far ahead, divided by all revenue in the period" className="hidden sm:table-cell px-4 py-2 text-right whitespace-nowrap">Share of money</th>
                  <th scope="col" title="Revenue divided by the number of orders sold" className="hidden md:table-cell px-4 py-2 text-right whitespace-nowrap">Average order</th>
                  <th scope="col" title="Active events that are this far from their date today" className="px-4 py-2 text-right whitespace-nowrap">Events now</th>
                  <th scope="col" className="px-4 py-2 text-right whitespace-nowrap" title="How often these listings sell compared with our average listing. 2× means twice as often; 0.5× means half as often. It is the share of orders divided by the share of listings.">Sells fast or slow?</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lead.map((b) => (
                  <tr key={b.key} className="hover:bg-slate-50/70">
                    <th scope="row" className="px-4 py-2.5 text-left font-medium text-slate-800 whitespace-nowrap">{b.label}</th>
                    <td className="px-4 py-2.5">
                      <div className="space-y-1" role="img" aria-label={`${pct(b.saleShare)} of orders, ${pct(b.listingShare)} of listings`}>
                        <div className="flex items-center gap-2"><div className="h-2 rounded-full bg-emerald-500" style={{ width: `${(b.saleShare / leadMax) * 100}%`, minWidth: b.saleShare ? 2 : 0 }} /><span className="text-xs tabular-nums text-slate-700">{pct(b.saleShare)} sales</span></div>
                        <div className="flex items-center gap-2"><div className="h-2 rounded-full bg-slate-300" style={{ width: `${(b.listingShare / leadMax) * 100}%`, minWidth: b.listingShare ? 2 : 0 }} /><span className="text-xs tabular-nums text-slate-500">{pct(b.listingShare)} listings</span></div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-800">{num(b.sales)}</td>
                    <td className="hidden sm:table-cell px-4 py-2.5 text-right tabular-nums text-slate-700">{pct(b.revenueShare)}</td>
                    <td className="hidden md:table-cell px-4 py-2.5 text-right tabular-nums text-slate-700">{b.sales ? money(b.avgSale) : '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{num(b.events)}</td>
                    <td className={`px-4 py-2.5 text-right tabular-nums font-medium ${b.pull == null ? 'text-slate-400' : b.pull >= 1 ? 'text-emerald-700' : b.pull < 0.5 ? 'text-rose-700' : 'text-slate-700'}`}>{b.pull == null ? '—' : `${b.pull >= 1.2 ? 'Fast' : b.pull < 0.8 ? 'Slow' : 'Average'} · ${b.pull.toFixed(1)}×`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="px-4 sm:px-5 py-3 text-xs text-slate-500 border-t border-slate-100">Under 0.5× (red) in the last column: listings that mostly wait. Pick a marketplace at the top to see its own buying window.</p>
        </section>

        {/* When buyers buy: for timing price changes and for who needs to be on hand to fill orders */}
        {times.total >= 30 && (
          <Card title="When buyers buy" icon={<CalendarClock className="w-4 h-4" />}
            subtitle={`Share of orders by day of the week, US Eastern time · ${period.label}${peak ? ` · busiest hours: ${hourLabel(peak.from)} to ${hourLabel(peak.from + 4)}, with ${pct(peak.share)} of orders` : ''}`}>
            <div className="grid grid-cols-7 gap-2 sm:gap-3 items-end h-36">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => {
                const n = times.weekdays[(i + 1) % 7], top = Math.max(...times.weekdays), share = (n / times.total) * 100;
                return (
                  <div key={d} className="flex flex-col items-center justify-end h-full gap-1" title={`${d}: ${num(n)} orders, ${pct(share)}`}>
                    <span className="text-xs font-medium tabular-nums text-slate-700">{pct(share)}</span>
                    <span className={`w-full max-w-16 rounded-t-md ${n === top ? 'bg-indigo-600' : 'bg-indigo-300'}`} style={{ height: `${Math.max(4, (n / top) * 70)}%` }} aria-hidden />
                    <span className="text-xs text-slate-500">{d}</span>
                  </div>
                );
              })}
            </div>
          </Card>
        )}

        {/* What sells: seats per sale and ticket type */}
        <div className="grid lg:grid-cols-2 gap-4">
          <Card title="How many tickets buyers take per order" icon={<Tag className="w-4 h-4" />} subtitle={`${period.label} · next to how many we offer in each size`}>
            <div className="flex items-center gap-4 text-[11px] text-slate-500 mb-3">
              <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-indigo-500" aria-hidden />Sales</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-0.5 h-3 bg-slate-400" aria-hidden />Our listings</span>
            </div>
            <ul className="space-y-2.5">
              {qty.map((b) => {
                const ratio = b.listingShare ? b.saleShare / b.listingShare : null;
                const tone = ratio == null || !b.sales ? null : ratio >= 1.25 ? 'up' : ratio <= 0.75 ? 'down' : null;
                return (
                  <li key={b.seats} className="grid grid-cols-[3.5rem_1fr_auto] items-center gap-3 text-sm"
                    title={`${b.label} seats: ${pct(b.saleShare)} of orders, ${pct(b.listingShare)} of listings`}>
                    <span className="text-slate-600 tabular-nums">{b.label} {b.seats === 1 ? 'seat' : 'seats'}</span>
                    <span className="relative h-2.5 rounded-full bg-slate-100">
                      <span className="absolute inset-y-0 left-0 rounded-full bg-indigo-500" style={{ width: `${b.saleShare}%` }} />
                      {b.listingShare > 0 && <span className="absolute -inset-y-1 w-0.5 rounded bg-slate-400" style={{ left: `${Math.min(99.5, b.listingShare)}%` }} aria-hidden />}
                    </span>
                    <span className="flex items-center justify-end gap-2 tabular-nums w-36">
                      {tone && (
                        <span className={`inline-flex items-center text-[11px] font-medium px-1 rounded ${tone === 'up' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                          {tone === 'up' ? <ArrowUpRight className="w-3 h-3" aria-hidden /> : <ArrowDownRight className="w-3 h-3" aria-hidden />}
                          <span className="sr-only">{tone === 'up' ? 'sells above its share of listings' : 'sells below its share of listings'}</span>
                        </span>
                      )}
                      <span className="font-semibold text-slate-900 w-10 text-right">{pct(b.saleShare)}</span>
                      <span className="text-xs text-slate-400 w-14 text-right">{b.sales ? money(b.avgSale) : '—'}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="Standard or resale tickets: which sell" icon={<LayoutGrid className="w-4 h-4" />} subtitle="Share of orders next to share of our listings, by ticket type">
            <div className="flex items-center gap-4 text-[11px] text-slate-500 mb-3">
              <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-indigo-500" aria-hidden />Sales</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-slate-300" aria-hidden />Our listings</span>
            </div>
            <ul className="space-y-4">
              {types.rows.map((t) => (
                <li key={t.key}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium text-slate-800">{t.key}</span>
                    <span className="tabular-nums text-xs text-slate-500">
                      <span className="text-sm font-semibold text-slate-900">{types.tagged ? pct(t.saleShare) : '—'}</span> of orders · {pct(t.listingShare)} of listings
                    </span>
                  </div>
                  <div className="mt-1.5 space-y-1" aria-hidden>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${t.saleShare}%` }} /></div>
                    <div className="h-1 rounded-full bg-slate-100 overflow-hidden"><div className="h-full rounded-full bg-slate-300" style={{ width: `${t.listingShare}%` }} /></div>
                  </div>
                </li>
              ))}
            </ul>
            {types.sales > 0 && types.tagged / types.sales < 0.5 && (
              <p className="mt-4 text-[11px] text-amber-700 bg-amber-50 rounded-lg px-2.5 py-1.5">
                Based on {num(types.tagged)} of {num(types.sales)} orders: Automatiq returns a ticket type on only {pct((types.tagged / types.sales) * 100)} of them.
              </p>
            )}
          </Card>
        </div>
        </Fold>
        <Fold id="orders" title="Which listings bring orders, and which fail?" hint="Each order traced back to the listing it sold from">
        <Suspense fallback={<div className="h-64 rounded-2xl ring-1 ring-slate-200 bg-slate-50 animate-pulse" />}>
          <OrdersListings from={period.from} to={period.to} market={market || undefined} periodKey={period.key} />
        </Suspense>
        </Fold>
          </>
        )}

        {tab === 'events' && (
          <>
        <TabHead title="Which events?" hint={carried.events >= 20 ? `Half of the revenue comes from ${num(carried.half)} of the ${num(carried.events)} events that sold` : 'Which are ahead, which sell most, and which to drop'} />
        {/* Portfolio health */}
        <Card className="lg:col-span-2 2xl:col-span-1" title="How are our active events doing?" icon={<Activity className="w-4 h-4" />} subtitle="Each event we list today falls in one group: took an order in the last 30 days, sold before but not in the last 30 days, no order yet, not selling for 14+ days, or too new to judge.">
          <div className="flex h-3 rounded-full overflow-hidden bg-slate-100 gap-0.5" role="img"
            aria-label={health.map((h) => `${STATUS[h.key].label} ${h.n}`).join(', ')}>
            {health.filter((h) => h.n).map((h) => (
              <span key={h.key} className={STATUS[h.key].bar} style={{ width: `${(h.n / Math.max(1, s.events)) * 100}%` }} />
            ))}
          </div>
          <dl className="mt-3 divide-y divide-slate-100">
            {health.map((h) => {
              const inner = (
                <>
                  <dt className="flex items-center gap-2 text-sm text-slate-700">
                    <span className={`w-2 h-2 rounded-full ${STATUS[h.key].dot}`} aria-hidden />{STATUS[h.key].label}
                  </dt>
                  <dd className="flex items-baseline gap-2">
                    <span className="text-sm font-semibold text-slate-900 tabular-nums">{num(h.n)}</span>
                    <span className="w-9 text-right text-xs text-slate-400 tabular-nums">{pct((h.n / Math.max(1, s.events)) * 100)}</span>
                  </dd>
                </>
              );
              const link = STATUS[h.key].link;
              const row = 'flex items-center justify-between gap-3 py-2';
              return link
                ? <Link key={h.key} href={`${href({ ...link, page: undefined })}#all-events`} className={`${row} -mx-2 px-2 rounded-lg hover:bg-slate-50 transition`}>{inner}</Link>
                : <div key={h.key} className={row}>{inner}</div>;
            })}
          </dl>
          {s.dead > 0 && (
            <p className="mt-3 text-xs text-slate-500">
              Of the {num(s.dead)} not selling, <Link href={`${href({ view: 'exclude', sort: 'soonest', page: undefined })}#all-events`} className="font-semibold text-rose-700 hover:underline">{num(deadSoon.length)} take place within {SOON_DAYS} days</Link>.
              The other {num(deadFar)} are further out, where few orders come{finalWeek ? <>: {pct(finalWeek)} of orders are placed in an event&rsquo;s last week</> : null}.
            </p>
          )}
          {all.some((r) => r.isNew) && (
            <p className="mt-4 flex items-start gap-2 text-xs text-sky-800 bg-sky-50 ring-1 ring-sky-100 rounded-lg px-3 py-2">
              <Sparkles className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden />
              <span>
                {num(all.filter((r) => r.isNew).length)} activated in the last {NEW_EVENT_DAYS} days:{' '}
                {newSelling.length > 0 && <Link href={href({ age: 'new', view: 'sold', page: undefined })} className="font-semibold text-emerald-700 hover:underline">{num(newSelling.length)} already selling</Link>}
                {newSelling.length > 0 && s.fresh > 0 && ', '}
                {s.fresh > 0 && <>{num(s.fresh)} too early to judge</>}
              </span>
            </p>
          )}
        </Card>
        {/* Leaderboards */}
        <div className={`grid lg:grid-cols-2 gap-4 [&>*]:min-w-0`}>
          <Board title="Best-selling events" subtitle={market ? `Each event's share of orders on ${marketName(market)}` : 'Each event\'s share of all our orders'} more={href({ view: 'sold', sort: undefined, page: undefined })}
            empty="No sales yet." rows={topSellers} barCls="bg-emerald-500"
            line={(r) => `${num(r.orders)} sales · ${money(r.avgSale)} avg${r.marketplaces[0] ? ` · mostly ${marketName(r.marketplaces[0].key)}` : ''}`}
            value={(r) => <span className="text-slate-900">{pct(share(r.orders))}</span>}
            bar={(r) => r.orders / (topSellers[0]?.orders || 1)} />
          <Board title="Events to reprice or remove" subtitle={`No order in ${EXCLUDE_DAYS}+ days of listing, and the event is within ${SOON_DAYS} days`} more={href({ view: 'exclude', sort: 'soonest', page: undefined })}
            download={`/dashboard/scorecard/export${href({ view: 'exclude', sort: 'listedLongest', page: undefined }).replace('/dashboard/scorecard', '')}`}
            empty={`No event within ${SOON_DAYS} days of its date has gone ${EXCLUDE_DAYS} days without an order.`} rows={neverSold} barCls="bg-rose-400"
            line={(r) => {
              const st = stockOf(r);
              const stock = !st ? '' : st.trend === 'down' ? ` · ${Math.abs(Math.round(st.pct))}% fewer seats on offer: may be selling elsewhere, not from us` : st.trend === 'flat' ? ' · seats on offer not moving: little demand' : ` · ${Math.round(st.pct)}% more seats on offer`;
              return `listed ${days(r.daysActive)} · ${num(r.listings)} listings${stock}`;
            }}
            value={(r) => <span className="text-rose-700 whitespace-nowrap">{inDays(r.daysOut ?? 0)}</span>}
            bar={(r) => 1 - Math.max(0, r.daysOut ?? 0) / SOON_DAYS} />
        </div>

        {/* Where our listings are actually live */}
        <section id="listed" aria-label="Where it is listed" className="bg-white rounded-2xl ring-1 ring-slate-200/80 overflow-hidden">
          <div className="px-4 sm:px-5 pt-4 pb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Are our listings on sale on every marketplace?</h2>
            <p className="text-xs text-slate-500">
              {data.listingStatus
                ? (() => {
                    // The rows count listings on events still active today; say that number, not the snapshot's whole total
                    const counted = Math.max(0, ...listed9.map((m) => m.total));
                    const left = data.listingStatus.listings - counted;
                    const ageH = (Date.now() - new Date(data.listingStatus.at).getTime()) / 3_600_000;
                    return (
                      <>
                        Of {num(counted)} listings on {category ? `${category} events` : 'events active today'}, how many are live on each market
                        {!category && left > 0 && <> ({num(left)} more were on events since stopped)</>}
                        {' · '}read {ageH < 1 ? 'under an hour ago' : ageH < 36 ? `${Math.round(ageH)} hour${Math.round(ageH) === 1 ? '' : 's'} ago` : day(new Date(data.listingStatus.at).toISOString())}
                        {ageH > 36 && <span className="ml-1.5 font-medium text-amber-700">· {Math.floor(ageH / 24)} days old: the read has not succeeded since</span>}
                      </>
                    );
                  })()
                : 'Automatiq is read every few hours; the first reading appears about 20 minutes after deploying.'}
            </p>
          </div>
          {listed9.length > 0 && (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <caption className="sr-only">Per marketplace: listings live, excluded and not synced, and how many of the not synced carry an error</caption>
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide font-medium text-slate-500 bg-slate-50/70">
                    <th scope="col" title="The marketplace" className="px-4 py-2">Market</th>
                    <th scope="col" title="Listings on sale there right now" className="px-4 py-2 w-1/3">Live</th>
                    <th scope="col" title="Kept off on purpose, by a note such as -gotick or a marketplace setting" className="px-4 py-2 text-right">Excluded</th>
                    <th scope="col" title="Automatiq holds these but has not put them up there" className="px-4 py-2 text-right whitespace-nowrap">Not synced</th>
                    <th scope="col" className="px-4 py-2 text-right whitespace-nowrap" title="Part of Not synced, not in addition to it">of which failing</th>
                    <th scope="col" title="The reason Automatiq gives most often when a listing fails" className="hidden md:table-cell px-4 py-2">Commonest error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {listed9.map((m) => (
                    <tr key={m.key} className={market === m.key ? 'bg-violet-50/60' : 'hover:bg-slate-50/70'}>
                      <th scope="row" className="px-4 py-2.5 text-left font-medium text-slate-800 whitespace-nowrap">{marketName(m.key)}</th>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 flex-1 rounded-full bg-slate-100 overflow-hidden" role="img" aria-label={`${pct(m.liveShare)} live`}>
                            <div className={`h-full rounded-full ${m.liveShare >= 90 ? 'bg-emerald-500' : m.liveShare >= 60 ? 'bg-amber-400' : 'bg-rose-500'}`} style={{ width: `${m.liveShare}%` }} />
                          </div>
                          <span className="w-24 text-xs tabular-nums text-slate-700 whitespace-nowrap">{pct(m.liveShare)} · {num(m.live)}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{num(m.excluded)}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums ${m.notSynced > m.total * 0.1 ? 'text-rose-700 font-medium' : 'text-slate-700'}`}>{num(m.notSynced)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{num(m.errors)}</td>
                      <td className="hidden md:table-cell px-4 py-2.5 text-xs text-slate-500 max-w-xs truncate" title={m.topError ?? undefined}>{m.topError ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="px-4 sm:px-5 py-3 text-xs text-slate-500 border-t border-slate-100">A listing that is not live on a market cannot sell there. Excluded: kept off on purpose (a note such as -gotick, or a market setting). Not synced: Automatiq has not put it up.</p>
        </section>

        {/* Every event */}
        <Fold id="every-event-fold" title="Every event that sold this period" hint="Including events that are over or stopped: the full record behind the totals">
        {/* Every event with an order in this period, whatever became of it: the true picture of the period */}
        {(() => {
          const kinds: Array<[string, typeof periodAll]> = [
            ['Active now', periodAll.filter((o) => listedAll.has(String(o.pos_event_id ?? '')))],
            // Three plain states. Whether a played event's record is still in the portal makes no difference to the reader.
            ['Event is over', groups.played], ['Event is over', groups.elsewherePlayed],
            ['Stopped, has not taken place yet', groups.stoppedEarly], ['Stopped, has not taken place yet', groups.elsewhereUpcoming],
          ];
          const byEvent = new Map<string, { name: string; venue: string; kind: string; at: number | null; sales: number; failed: number; revenue: number; last: number }>();
          // A few orders arrive without an event id. They belong to the event with the same name on the same day,
          // not to a second row of their own; only when no such event exists do they stand under their name.
          const nameKey = (o: (typeof periodAll)[number]) => `${(o.event_name ?? '').trim().toLowerCase()}|${o.occurs_at ? new Date(o.occurs_at).toISOString().slice(0, 10) : ''}`;
          const idByName = new Map<string, string>();
          for (const o of periodAll) if (o.pos_event_id && !idByName.has(nameKey(o))) idByName.set(nameKey(o), String(o.pos_event_id));
          const seenKind = new Map<string, string>();
          for (const [kind, os] of kinds) for (const o of os) {
            const k = o.pos_event_id ? String(o.pos_event_id) : idByName.get(nameKey(o)) ?? `name:${nameKey(o)}`;
            // One row per event: an order joining an event already listed keeps that event's status
            if (!seenKind.has(k)) seenKind.set(k, kind);
            const e = byEvent.get(k) ?? byEvent.set(k, { name: o.event_name || '(no name on the order)', venue: o.venue ?? '', kind: seenKind.get(k) ?? kind, at: o.occurs_at ? new Date(o.occurs_at).getTime() : null, sales: 0, failed: 0, revenue: 0, last: 0 }).get(k)!;
            if (o.status === 'rejected') { e.failed++; continue; }
            e.sales++; e.revenue += o.total ?? 0;
            e.last = Math.max(e.last, o.order_date ? new Date(o.order_date).getTime() : 0);
          }
          const rows = [...byEvent.values()].sort((a, b) => b.revenue - a.revenue);
          if (rows.length === 0) return null;
          const SHOWN = 300;
          const sum = { sales: 0, failed: 0, revenue: 0 };
          const perKind = new Map<string, { events: number; sales: number; revenue: number }>();
          for (const r of rows) {
            sum.sales += r.sales; sum.failed += r.failed; sum.revenue += r.revenue;
            const k = perKind.get(r.kind) ?? perKind.set(r.kind, { events: 0, sales: 0, revenue: 0 }).get(r.kind)!;
            k.events++; k.sales += r.sales; k.revenue += r.revenue;
          }
          return (
            <section id="every-event" aria-label="Every event that sold" className="bg-white rounded-2xl ring-1 ring-slate-200/80 overflow-hidden">
              <div className="px-4 sm:px-5 pt-4 pb-3">
                <p className="text-xs text-slate-500">
                  The true count for {period.label}: <b className="text-slate-700">{num(sum.sales)} orders sold</b> worth <b className="text-slate-700">{money(sum.revenue)}</b> on {num(rows.length)} events
                  {sum.failed > 0 && <>, plus {num(sum.failed)} NLA</>}. An event stays in this list after its date has passed or we stopped listing it, so the month does not shrink.
                  {rows.length > SHOWN && ` Showing the ${SHOWN} with the most revenue.`}
                </p>
                <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                  {[...perKind].map(([kind, k]) => (
                    <li key={kind}><b className="text-slate-800">{kind}</b>: {num(k.events)} events · {num(k.sales)} orders · {money(k.revenue)}</li>
                  ))}
                </ul>
              </div>
              <div className="overflow-auto max-h-[28rem]">
                <table className="min-w-full text-sm">
                  <thead className="sticky top-0 bg-slate-50">
                    <tr className="text-left text-[11px] uppercase tracking-wide font-medium text-slate-500">
                      <th scope="col" title="The event and where it is held" className="px-4 py-2">Event</th>
                      <th scope="col" title="Active now: we are listing it today. Event is over: its date has passed. Stopped: we stopped listing it before its date." className="px-4 py-2">Where it stands</th>
                      <th scope="col" title="When the event takes place, in the venue's local time" className="px-4 py-2 whitespace-nowrap">Event date</th>
                      <th scope="col" title="Orders in this period that went through" className="px-4 py-2 text-right whitespace-nowrap">Orders sold</th>
                      <th scope="col" title="Orders in this period we had to refuse. Not counted in orders sold or in revenue." className="px-4 py-2 text-right">NLA</th>
                      <th scope="col" title="Money from the orders sold" className="px-4 py-2 text-right">Revenue</th>
                      <th scope="col" title="Date of the most recent order sold (US Eastern)" className="px-4 py-2 whitespace-nowrap">Last order</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(0, SHOWN).map((r, i) => (
                      <tr key={i} className="text-slate-700">
                        <td className="px-4 py-2 max-w-[22rem]" title={r.name}>
                          <span className="block truncate text-slate-900">{r.name}</span>
                          {r.venue && <span className="block truncate text-xs text-slate-500">{r.venue}</span>}
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">
                          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${r.kind === 'Active now' ? 'bg-emerald-50 text-emerald-700' : r.kind === 'Event is over' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-800'}`}>{r.kind}</span>
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap tabular-nums">{r.at ? day(new Date(r.at).toISOString()) : '—'}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{num(r.sales)}</td>
                        <td className={`px-4 py-2 text-right tabular-nums ${r.failed ? 'text-rose-700' : 'text-slate-400'}`}>{num(r.failed)}</td>
                        <td className="px-4 py-2 text-right tabular-nums font-medium text-slate-900">{money(r.revenue)}</td>
                        <td className="px-4 py-2 whitespace-nowrap tabular-nums">{r.last ? day(new Date(r.last).toISOString()) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })()}
        </Fold>
        <Fold id="all-events" open title="Every active event" hint={`All ${num(all.length)} events we list today, one row each: search, sort and filter`}>
        <section aria-label="Every event" className="bg-white rounded-2xl ring-1 ring-slate-200/80 overflow-hidden">
          {/* Title, search, sort */}
          <div className="px-4 sm:px-5 pt-4 flex flex-wrap items-center gap-3">
            <div className="min-w-0 mr-auto">
              <p className="text-sm text-slate-600"><b className="font-semibold text-slate-900">{num(rows.length)}</b> shown · sorted by {SORT_LABEL[sort].toLowerCase()}</p>
            </div>
            <form action="/dashboard/scorecard" className="relative w-full sm:w-64 order-last sm:order-none">
              {Object.entries({ period: period.key !== monthKey(now) ? period.key : '', view: view !== 'all' ? view : '', sort: sort !== 'sales' ? sort : '', market, category, age, size: perPage !== 50 ? String(perPage) : '' })
                .filter(([, v]) => v).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden />
              <label htmlFor="scorecard-q" className="sr-only">Search events</label>
              <input id="scorecard-q" name="q" defaultValue={q} placeholder="Search event or venue" type="search"
                className="w-full h-9 pl-9 pr-3 text-sm rounded-xl ring-1 ring-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </form>
            <FilterMenu label="Sort" icon={<TrendingUp className="w-3.5 h-3.5" />} selected={sort === 'sales' ? '' : sort} tone="indigo"
              options={SORTS.map((o) => ({ key: o === 'sales' ? '' : o, label: SORT_LABEL[o], hint: SORT_HINT[o], href: href({ sort: o === 'sales' ? undefined : o, page: undefined }) }))} />
          </div>

          {/* Show tabs */}
          <nav aria-label="Show" className="px-4 sm:px-5 mt-3 flex gap-5 overflow-x-auto border-b border-slate-200 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {VIEWS.map((v) => {
              const on = view === v;
              const dot = { all: 'bg-slate-400', sold: 'bg-emerald-500', exclude: 'bg-rose-500', never: 'bg-orange-400', failed: 'bg-rose-300' }[v];
              return (
                <Link key={v} href={href({ view: v === 'all' ? undefined : v, page: undefined })} aria-current={on ? 'page' : undefined}
                  className={`relative inline-flex items-center gap-2 py-2.5 text-sm whitespace-nowrap transition ${on ? 'text-slate-900 font-semibold' : 'text-slate-500 hover:text-slate-800'}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${dot}`} aria-hidden />
                  {VIEW_LABEL[v]}
                  <span className={`text-xs tabular-nums px-1.5 py-0.5 rounded-full ${on ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    {num(all.filter((r) => inView(r, v) && inAge(r, age) && (!q || r.name.toLowerCase().includes(q.toLowerCase()) || r.venue.toLowerCase().includes(q.toLowerCase()))).length)}
                  </span>
                  {on && <span className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-slate-900" aria-hidden />}
                </Link>
              );
            })}
          </nav>

          {/* Active for: how sell-through grows with time */}
          <nav aria-label="Active for" className="px-4 sm:px-5 py-3 border-b border-slate-100 bg-slate-50/50">
            <div className="flex items-center gap-2 mb-2">
              <CalendarClock className="w-3.5 h-3.5 text-slate-400" aria-hidden />
              <p className="text-xs font-medium text-slate-600">Active for</p>
              <p className="text-[11px] text-slate-400 hidden sm:block">· the bar is how many of those events have sold</p>
            </div>
            <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {[{ key: '', label: 'Any time' }, ...AGES.map((a) => ({ key: a.key, label: a.label }))].map((a) => {
                const on = age === a.key;
                const group = a.key ? beforeAge.filter((r) => inAge(r, a.key)) : beforeAge;
                const sold = group.filter((r) => r.orders > 0).length;
                const rate = group.length ? (sold / group.length) * 100 : 0;
                const isNew = a.key === 'new';
                return (
                  <Link key={a.key || 'any'} href={href({ age: a.key || undefined, page: undefined })} aria-current={on ? 'page' : undefined}
                    className={`shrink-0 min-w-[9.5rem] flex-1 rounded-xl px-3 py-2 ring-1 transition ${on ? (isNew ? 'bg-sky-50 ring-sky-400' : 'bg-white ring-indigo-400 shadow-sm') : 'bg-white ring-slate-200 hover:ring-slate-300'}`}>
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={`text-xs ${on ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>{a.label}</span>
                      <span className="text-sm font-semibold tabular-nums text-slate-900">{num(group.length)}</span>
                    </span>
                    <span className="mt-1.5 block h-1 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
                      <span className={`block h-full rounded-full ${isNew ? 'bg-sky-400' : 'bg-emerald-500'}`} style={{ width: `${rate}%` }} />
                    </span>
                    <span className={`mt-1 block text-[11px] ${isNew ? 'text-sky-700' : 'text-slate-500'}`}>
                      {isNew ? `${num(sold)} already selling` : `${pct(rate)} sold · ${num(group.length - sold)} not yet`}
                    </span>
                  </Link>
                );
              })}
            </div>
          </nav>

          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <caption className="sr-only">Active events with their sales in {period.label}</caption>
              <thead className="border-b border-slate-200">
                <tr className="text-left text-[11px] uppercase tracking-wide font-medium text-slate-500 bg-white/95 backdrop-blur">
                  <SortTh label="Event" by="soonest" sort={sort} href={href} />
                  <SortTh label="Activated" by="listedLongest" sort={sort} href={href} className="hidden sm:table-cell" />
                  <SortTh label="Orders sold" by="sales" sort={sort} href={href} right />
                  <SortTh label="Average order" by="average" sort={sort} href={href} right className="hidden md:table-cell" />
                  <SortTh label="NLA" by="failed" sort={sort} href={href} right />
                  <th scope="col" className="px-4 py-2.5 whitespace-nowrap">Selling on</th>
                  <SortTh label="Last order" by="lastSale" sort={sort} href={href} className="hidden lg:table-cell" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((r) => (
                  <tr key={r.id} className="group hover:bg-indigo-50/30 transition-colors">
                    <td className="px-4 py-3 max-w-md 2xl:max-w-2xl">
                      <Link href={`/dashboard/scorecard/${r.id}`} className="font-medium text-slate-900 group-hover:text-indigo-700 truncate block">{r.name || 'Unnamed event'}</Link>
                      <div className="flex items-center gap-2 mt-1 min-w-0">
                        <span className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded-md ring-1 ring-inset ${STATUS[r.status].badge}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${STATUS[r.status].dot}`} aria-hidden />{STATUS[r.status].label}
                        </span>
                        <span className="shrink-0 text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-violet-50 text-violet-700">{r.type}</span>
                        <span className="text-xs text-slate-500 truncate">{[r.venue, eventWhen(r)].filter(Boolean).join(' · ')}</span>
                      </div>
                    </td>
                    <td className="hidden sm:table-cell px-4 py-3 whitespace-nowrap">
                      <span className="text-slate-700">{day(r.addedAt)}</span>
                      <p className={`text-xs ${r.isNew ? (r.orders ? 'text-emerald-700 font-medium' : 'text-sky-700 font-medium') : 'text-slate-400'}`}>{days(r.daysActive)}{r.isNew && (r.orders ? ' · new, selling' : ' · new')}</p>
                      <StockChip change={stockOf(r)} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      {r.orders ? (
                        <>
                          <span className="tabular-nums font-semibold text-slate-900">{num(r.orders)}</span>
                          <p className="text-xs text-slate-400 tabular-nums">{pct(share(r.orders))} of orders</p>
                        </>
                      ) : <span className="text-slate-300">0</span>}
                    </td>
                    <td className="hidden md:table-cell px-4 py-3 text-right tabular-nums whitespace-nowrap">
                      {r.orders ? <><span className="text-slate-900">{money(r.avgSale)}</span><p className="text-xs text-slate-400">{(r.seats / r.orders).toFixed(1)} seats</p></> : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                      {r.failed
                        ? <><span className="text-rose-600 font-medium">{r.failed}</span><p className="text-xs text-slate-400">{Math.round(r.failRate)}%</p></>
                        : <span className="text-slate-300">0</span>}
                    </td>
                    <td className="px-4 py-3">
                      {r.marketplaces.length ? (
                        <div className="flex flex-wrap gap-1 max-w-[14rem]">
                          {r.marketplaces.slice(0, 3).map((m) => (
                            <span key={m.key} className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 capitalize whitespace-nowrap">
                              {marketName(m.key)}<span className="text-slate-400 tabular-nums">{m.orders}</span>
                            </span>
                          ))}
                          {r.marketplaces.length > 3 && <span className="text-[11px] text-slate-400">+{r.marketplaces.length - 3}</span>}
                        </div>
                      ) : <span className="text-slate-300">—</span>}
                    </td>
                    <td className="hidden lg:table-cell px-4 py-3 text-slate-600 whitespace-nowrap">{ago(r.lastOrderAt)}</td>
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr><td colSpan={7} className="px-4 py-16 text-center">
                    <p className="text-sm font-medium text-slate-700">No events match these filters</p>
                    <Link href={href({ view: undefined, age: undefined, q: undefined, page: undefined })} className="mt-1 inline-block text-xs font-medium text-indigo-600 hover:text-indigo-800">Clear tab, age and search</Link>
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-t border-slate-100 bg-slate-50/50 text-xs text-slate-500">
            <div className="flex items-center gap-3">
              <p className="tabular-nums">
                {rows.length === 0 ? 'No events' : <>Showing <span className="font-medium text-slate-800">{num((page - 1) * perPage + 1)}–{num(Math.min(page * perPage, rows.length))}</span> of <span className="font-medium text-slate-800">{num(rows.length)}</span></>}
              </p>
              <span className="hidden sm:inline-flex items-center gap-1" aria-label="Rows per page">
                <span className="text-slate-400">Rows</span>
                {SIZES_PER_PAGE.map((n) => (
                  <Link key={n} href={href({ size: n === 50 ? undefined : String(n), page: undefined })} aria-current={perPage === n ? 'page' : undefined}
                    className={`px-2 py-1 rounded-md tabular-nums ${perPage === n ? 'bg-white ring-1 ring-slate-200 text-slate-900 font-medium shadow-sm' : 'hover:text-slate-900'}`}>{n}</Link>
                ))}
              </span>
            </div>
            {pages > 1 && (
              <nav aria-label="Pages" className="flex items-center gap-1">
                <PageLink href={href({ page: String(page - 1) })} disabled={page <= 1} label="Previous page"><ChevronLeft className="w-4 h-4" aria-hidden /></PageLink>
                {pageList(page, pages).map((n, i) => n === '…'
                  ? <span key={`gap${i}`} className="px-1 text-slate-400">…</span>
                  : <Link key={n} href={href({ page: n === 1 ? undefined : String(n) })} aria-current={n === page ? 'page' : undefined}
                      className={`min-w-8 h-8 px-2 inline-flex items-center justify-center rounded-lg tabular-nums transition ${n === page ? 'bg-slate-900 text-white font-semibold' : 'text-slate-600 hover:bg-white hover:ring-1 hover:ring-slate-200'}`}>{n}</Link>)}
                <PageLink href={href({ page: String(page + 1) })} disabled={page >= pages} label="Next page"><ChevronRight className="w-4 h-4" aria-hidden /></PageLink>
              </nav>
            )}
          </div>
        </section>
        </Fold>
          </>
        )}

        <details className="pt-4 text-xs text-slate-500 leading-relaxed">
          <summary className="cursor-pointer select-none font-medium hover:text-slate-800">How these numbers are counted</summary>
          <p className="mt-2">
          Orders come from Automatiq: this month and last are read live on each load, older months from the stored copy. Revenue, orders and rejections count every order; the health chart and the scored list cover only events we list today.
          &ldquo;Activated&rdquo; is when scraping was last switched on; for events started before this was recorded it is estimated from their oldest live listing, so a markup change can make it read later.
          Events activated under {NEW_EVENT_DAYS} days ago are marked new and never counted as not selling. NLA orders are left out of orders sold, revenue and averages.
          Days and months run on US Eastern time.
          </p>
        </details>
      </div>
    </div>
  );
}

/** A group of sections that starts folded: detail a reader opens when they want it, one level below the page. */
interface Todo { n: string; title: string; why: string; action: string; href: string; red?: boolean }

/** The decisions list: a number, what it is in plain words, and what to do about it. */
function TodoList({ items }: { items: Todo[] }) {
  return (
    <section id="todo" aria-label="What to do now" className="scroll-mt-32 rounded-[22px] bg-slate-100/80 ring-1 ring-slate-200/70 p-1.5">
      <div className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-[0_1px_2px_rgba(15,23,42,0.05),0_14px_30px_-20px_rgba(15,23,42,0.22)] overflow-hidden">
      <div className="px-4 sm:px-5 pt-4 pb-3">
        <h2 className="text-lg font-semibold tracking-tight text-slate-950">What to do now</h2>
        <p className="text-sm text-slate-500">Most urgent first. Click a line to open its list.</p>
      </div>
      {items.length === 0 ? <p className="px-4 sm:px-5 pb-5 text-sm text-slate-500">Nothing needs a decision right now.</p> : (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {items.map((t, i) => (
            <li key={t.title}>
              <Link href={t.href} className={`flex items-center gap-3 sm:gap-5 px-4 sm:px-5 py-3 transition ${i === 0 ? 'bg-indigo-50/50 shadow-[inset_3px_0_0_#1f47db] hover:bg-indigo-50' : 'hover:bg-slate-50'}`}>
                <span className={`w-16 sm:w-24 shrink-0 text-right text-xl sm:text-2xl font-semibold tracking-tight tabular-nums ${t.red ? 'text-rose-700' : 'text-slate-950'}`}>{t.n}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-slate-900">{t.title}{i === 0 && <span className="ml-2 align-middle text-[11px] font-medium text-indigo-700">start here</span>}</span>
                  <span className="block text-xs text-slate-500">{t.why}</span>
                </span>
                <span className="hidden sm:flex shrink-0 items-center gap-1 text-sm font-medium text-indigo-700">{t.action}<ChevronRight className="w-4 h-4" aria-hidden /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      </div>
    </section>
  );
}

/** The list with the rows that come from the risk and pace models added on top; any that cannot be read is left out. */
async function Decisions({ items, seesOrders, nlaHref, priceHref }: { items: Todo[]; seesOrders: boolean; nlaHref: string; priceHref: string }) {
  const [risks, lines, outlook] = await Promise.all([
    seesOrders ? openOrderRisks(1).catch(() => null) : null,
    seesOrders ? riskyLines(1).catch(() => null) : null,
    sellingOutlook().catch(() => null),
  ]);
  const flagged = risks ? risks.high + risks.medium : 0, rows = lines ? lines.high + lines.medium : 0;
  const ahead = outlook?.events.filter((e) => e.verdict === 'ahead').length ?? 0, behind = outlook?.events.filter((e) => e.verdict === 'behind').length ?? 0;
  const first: Todo[] = [
    ...(flagged ? [{ n: String(flagged), red: true, title: `open ${flagged === 1 ? 'order is' : 'orders are'} at risk of ending as NLA`,
      why: `Of ${risks!.open} open orders. The longer they wait, the more likely the seats are gone.`, action: 'Buy these tickets first', href: nlaHref }] : []),
    ...(rows ? [{ n: String(rows), red: true, title: `${rows === 1 ? 'listing sits' : 'listings sit'} in a row where seats sold in the last 24 hours`,
      why: 'After one sale in a row, the other seats listed there are often gone too.', action: 'Check these seats or pull them', href: nlaHref }] : []),
  ];
  const price: Todo[] = [
    ...(ahead ? [{ n: String(ahead), title: `${ahead === 1 ? 'event sells' : 'events sell'} much faster than similar events`,
      why: 'The price may be lower than it needs to be.', action: 'Check whether the markup can go up', href: priceHref }] : []),
    ...(behind ? [{ n: String(behind), title: `${behind === 1 ? 'event sells' : 'events sell'} much slower than similar events`,
      why: 'The price may be too high, or demand is low.', action: 'Check the price', href: priceHref }] : []),
  ];
  return <TodoList items={[...first, ...items.slice(0, 2), ...price, ...items.slice(2)]} />;
}

function Fold({ id, title, hint, open, children }: { id: string; title: string; hint: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details id={id} open={open} className="group/fold scroll-mt-32 pt-4">
      <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
        <h2 className="text-lg font-semibold tracking-tight text-slate-950 flex items-center gap-1.5">
          <ChevronDown className="w-4 h-4 text-slate-400 -rotate-90 transition-transform group-open/fold:rotate-0" aria-hidden />{title}
        </h2>
        <p className="text-sm text-slate-500">{hint}</p>
        <span className="ml-auto text-xs font-medium text-indigo-700 group-open/fold:hidden">Show</span>
        <span className="ml-auto text-xs font-medium text-slate-500 hidden group-open/fold:inline">Hide</span>
      </summary>
      <div className="mt-4 space-y-4">{children}</div>
    </details>
  );
}

/** The top of a tab: the question it answers and the short answer. */
function TabHead({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="pt-2">
      <h2 className="text-2xl sm:text-[28px] font-bold tracking-[-0.02em] text-slate-950">{title}</h2>
      <p className="mt-1 text-sm text-slate-600 max-w-3xl">{hint}</p>
    </div>
  );
}

function Card({ title, subtitle, icon, className = '', children }: { title: string; subtitle?: string; icon?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className={`bg-white rounded-2xl ring-1 ring-slate-200/80 p-4 sm:p-5 ${className}`}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">{icon && <span className="text-slate-400" aria-hidden>{icon}</span>}{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="py-6 text-sm text-slate-500 text-center">{children}</p>;

function Kpi({ icon, label, value, exact, note, noteTitle, action, red, spark, delta = null, compare, points, lowerIsBetter, href, hero }: {
  icon: React.ReactNode; label: string; value: string; note: string;
  /** The longer explanation behind the note, shown on hover. */
  noteTitle?: string;
  /** Kept for call sites; colour is reserved for numbers past what is acceptable. */
  tone?: string;
  /** The unrounded figure, shown on hover. */
  exact?: string;
  /** What to do about this number, when it calls for something. */
  action?: string;
  /** Print the number in red: it is past what is acceptable. */
  red?: boolean;
  /** Six months, oldest first, drawn as a small trend line. */
  spark?: number[];
  lowerIsBetterSpark?: boolean;
  delta?: number | null; compare?: string | null; points?: boolean; lowerIsBetter?: boolean; href?: string;
  /** One of the headline numbers in the strip at the top of the page */
  hero?: boolean;
}) {
  const better = delta == null ? null : lowerIsBetter ? delta < 0 : delta > 0;
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-slate-500">{label}</p>
        {!hero && <span className={`w-8 h-8 rounded-lg flex items-center justify-center ${red ? 'text-rose-600 bg-rose-50' : 'text-slate-500 bg-slate-100'}`} aria-hidden>{icon}</span>}
      </div>
      <p title={exact} className={`font-semibold tabular-nums tracking-tight ${hero ? 'text-3xl sm:text-4xl mt-2' : 'text-2xl sm:text-3xl mt-2'} ${red ? 'text-rose-700' : 'text-slate-950'}`}>{value}</p>
      <div className={`${hero ? 'mt-3' : 'mt-2'} flex flex-wrap items-center gap-x-2 gap-y-1 text-xs`}>
        {delta != null && Math.abs(delta) >= 0.05 && (
          <span className={`inline-flex items-center gap-0.5 font-medium px-1.5 py-0.5 rounded-md ${better ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}
            title={compare ?? undefined}>
            {delta > 0 ? <ArrowUpRight className="w-3 h-3" aria-hidden /> : <ArrowDownRight className="w-3 h-3" aria-hidden />}
            {!points && delta >= 900 ? `${Math.round(delta / 100 + 1)}× more` : `${Math.abs(delta).toFixed(points ? 1 : 0)}${points ? ' pts' : '%'}`}
            <span className="sr-only"> {compare}</span>
          </span>
        )}
        {note && <span className="text-slate-500" title={noteTitle}>{note}</span>}
      </div>
      {delta != null && compare && <p className="text-[11px] mt-1 text-slate-400">{compare}</p>}
      {spark && spark.length > 1 && <div className={hero ? 'mt-auto' : undefined}><Spark values={spark} accent={hero} /></div>}
      {action && <p className="mt-2 text-xs font-medium text-indigo-700 flex items-center gap-1"><ArrowRight className="w-3 h-3 shrink-0" aria-hidden />{action}</p>}
    </>
  );
  const cls = hero ? 'bg-white p-4 sm:p-5 flex flex-col' : 'bg-white rounded-2xl ring-1 ring-slate-200/80 p-4 block';
  return href ? <Link href={href} className={`${cls} ${hero ? 'hover:bg-slate-50' : 'hover:ring-indigo-300'} transition`}>{body}</Link> : <div className={cls}>{body}</div>;
}

/** A six-month trend line in one quiet colour: the change chip beside the number already says better or worse. */
function Spark({ values, accent }: { values: number[]; accent?: boolean }) {
  const w = 120, h = 28, max = Math.max(...values), min = Math.min(...values), span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - min) / span) * (h - 6)] as const);
  const [lx, ly] = pts[pts.length - 1];
  return (
    <div className="mt-3 flex items-center gap-2" title="Last 6 months; this month at today's pace">
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden className="overflow-visible">
        <polyline points={pts.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={accent ? '#5b84fa' : '#94a3b8'} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={lx} cy={ly} r={2.5} fill={accent ? '#1f47db' : '#475569'} />
      </svg>
      <span className="text-[11px] hidden sm:inline text-slate-400">6 months</span>
    </div>
  );
}

/** A round axis top just above the tallest bar: 3,456 → 3,500. */
function niceTop(n: number) {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  return (Math.ceil((n / p) * 2) / 2) * p;
}

function MonthChart({ months, picked, href, now, sameDays }: {
  months: Array<{ key: string; label: string; current: boolean; orders: number; failed: number; avgSale: number }>;
  picked: string; href: (key: string) => string; now: number;
  /** The month in progress against the same days of the month before: its change in percent, and those days in words. */
  sameDays: { d: number | null; label: string } | null;
}) {
  // The month in progress also gets where it is heading at today's pace
  const pace = (m: (typeof months)[number]) => {
    if (!m.current) return null;
    const [y, mo] = m.key.split('-').map(Number);
    const start = easternMidnight(y, mo - 1), end = easternMidnight(y, mo);
    const done = (now - start) / (end - start);
    return done > 0.05 ? Math.round((m.orders - m.failed) / done) : null;
  };
  const top = niceTop(Math.max(1, ...months.map((m) => Math.max(m.orders, pace(m) ?? 0))));
  const h = (n: number) => `${(n / top) * 100}%`;
  const cols = { gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` };
  const best = Math.max(...months.map((m) => m.orders - m.failed));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 mb-5">
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-indigo-500" aria-hidden />Orders sold</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-rose-400" aria-hidden />NLA</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-indigo-100 ring-1 ring-inset ring-indigo-300" aria-hidden />Expected by month end, at today&rsquo;s pace</span>
      </div>

      <div className="relative h-60 ml-11">
        {[1, 0.75, 0.5, 0.25, 0].map((f) => (
          <div key={f} className={`absolute inset-x-0 border-t ${f === 0 ? 'border-slate-300' : 'border-slate-100'}`} style={{ bottom: `${f * 100}%` }} aria-hidden>
            <span className="absolute -left-11 -translate-y-1/2 w-9 text-right text-[11px] tabular-nums text-slate-400">{num(top * f)}</span>
          </div>
        ))}
        <div className="absolute inset-0 grid gap-3 sm:gap-6 px-1" style={cols}>
          {months.map((m) => {
            const good = m.orders - m.failed;
            const on = picked === m.key;
            const p = pace(m);
            return (
              <Link key={m.key} href={href(m.key)} aria-current={on ? 'page' : undefined}
                aria-label={`${m.label}: ${good} orders sold, ${m.failed} NLA${p ? `, expected ${p} by month end` : ''}`}
                title={`${m.label}\n${num(good)} sold · ${num(m.failed)} rejected${m.orders ? ` · ${money(m.avgSale)} average order` : ''}${p ? `\nExpected by month end: ${num(p)}` : ''}`}
                className={`group relative h-full flex justify-center rounded-xl transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${on ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}>
                {p != null && p > good && (
                  <span className="absolute bottom-0 w-4/5 max-w-[4.5rem] rounded-t-lg bg-indigo-100 ring-1 ring-inset ring-indigo-300" style={{ height: h(p) }} aria-hidden />
                )}
                <span className="absolute bottom-0 w-4/5 max-w-[4.5rem] flex flex-col justify-end rounded-t-lg overflow-hidden shadow-sm" style={{ height: h(m.orders), minHeight: m.orders ? 4 : 0 }} aria-hidden>
                  {m.failed > 0 && <span className="bg-rose-400" style={{ height: `${(m.failed / m.orders) * 100}%`, minHeight: 2 }} />}
                  <span className={`flex-1 transition ${on ? 'bg-indigo-600' : m.current ? 'bg-indigo-500 group-hover:bg-indigo-600' : 'bg-indigo-400 group-hover:bg-indigo-500'}`} />
                </span>
                <span className="absolute flex flex-col items-center leading-tight" style={{ bottom: `calc(${h(Math.max(m.orders, p ?? 0))} + 6px)` }}>
                  <span className={`text-sm font-semibold tabular-nums ${on ? 'text-indigo-700' : 'text-slate-900'}`}>{num(good)}</span>
                  {good === best && good > 0 && months.length > 1 && <span className="text-[10px] font-medium text-emerald-700">best</span>}
                </span>
              </Link>
            );
          })}
        </div>
      </div>

      <div className="ml-11 mt-3 grid gap-3 sm:gap-6 px-1" style={cols}>
        {months.map((m, i) => {
          const good = m.orders - m.failed;
          const before = i ? months[i - 1].orders - months[i - 1].failed : 0;
          // A month in progress is never set against a whole month: only against the same days of the month before
          const d = m.current ? sameDays?.d ?? null : i && before ? ((good - before) / before) * 100 : null;
          const on = picked === m.key;
          const [name, year] = m.label.split(' ');
          return (
            <div key={m.key} className="text-center space-y-1">
              <p className={`text-xs ${on ? 'text-indigo-700 font-semibold' : 'text-slate-700 font-medium'}`}>
                {name.slice(0, 3)}{(i === 0 || name.startsWith('Jan')) && year ? <span className="text-slate-400 font-normal"> {year}</span> : null}
              </p>
              <p className="text-[11px] tabular-nums text-slate-500" title="Revenue from the orders sold">{good ? money(m.avgSale * good) : '—'}</p>
              {d != null && Math.abs(d) >= 1 ? (
                <p className={`inline-block rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${d > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}
                  title={m.current ? `So far this month against the same days of the month before (${sameDays?.label})` : 'Against the month before'}>
                  {d > 0 ? '▲' : '▼'} {Math.abs(Math.round(d))}%
                </p>
              ) : <p className="text-[10px] text-transparent select-none" aria-hidden>·</p>}
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-slate-400">Under each month: revenue, and the change from the month before. The month in progress is compared only with the same days of the month before{sameDays ? ` (${sameDays.label})` : ''}.</p>
    </div>
  );
}

/** Seats on offer since the first daily snapshot. Falling hints at buyers elsewhere but does not prove a sale: seats can also be taken down or repriced. */
function StockChip({ change }: { change: ReturnType<typeof stockChange> }) {
  if (!change) return null;
  const { trend, pct: p, since } = change;
  const cls = trend === 'down' ? 'bg-amber-50 text-amber-800' : trend === 'up' ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-600';
  return (
    <span title={`Seats on offer since ${since}: ${trend === 'down' ? 'falling: tickets may be selling somewhere else, or were taken down' : trend === 'up' ? 'rising' : 'about the same, so little demand'}`}
      className={`mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium px-1.5 py-0.5 rounded ${cls}`}>
      {trend === 'down' ? <ArrowDownRight className="w-3 h-3" aria-hidden /> : trend === 'up' ? <ArrowUpRight className="w-3 h-3" aria-hidden /> : null}
      seats on offer {trend === 'flat' ? 'not moving' : `${p > 0 ? '+' : '−'}${Math.abs(Math.round(p))}%`}
    </span>
  );
}

function Board({ title, subtitle, more, download, empty, rows, line, value, bar, barCls }: {
  title: string; subtitle: string; more: string; download?: string; empty: string; rows: ScoreRow[];
  line: (r: ScoreRow) => string; value: (r: ScoreRow) => React.ReactNode; bar: (r: ScoreRow) => number; barCls: string;
}) {
  return (
    <section aria-label={title} className="bg-white rounded-2xl ring-1 ring-slate-200/80 flex flex-col">
      <div className="px-4 pt-4 pb-2">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        <p className="text-xs text-slate-500">{subtitle}</p>
      </div>
      {rows.length === 0 ? <div className="flex-1"><Empty>{empty}</Empty></div> : (
        <ol className="px-4 flex-1">
          {rows.map((r, i) => (
            <li key={r.id} className="py-2.5 border-b border-slate-100 last:border-0">
              <div className="flex items-baseline gap-3">
                <span className="w-5 h-5 rounded-md bg-slate-100 text-[11px] text-slate-500 tabular-nums shrink-0 flex items-center justify-center">{i + 1}</span>
                <Link href={`/dashboard/scorecard/${r.id}`} className="text-sm font-medium text-slate-800 hover:text-indigo-600 truncate flex-1 min-w-0">{r.name}</Link>
                <span className="text-sm font-semibold tabular-nums shrink-0">{value(r)}</span>
              </div>
              <div className="pl-8 mt-1">
                <p className="text-xs text-slate-500 truncate">{line(r)}</p>
                <div className="h-1 rounded-full bg-slate-100 mt-1.5 overflow-hidden" aria-hidden>
                  <div className={`h-full rounded-full ${barCls}`} style={{ width: `${Math.max(4, bar(r) * 100)}%` }} />
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between gap-3 text-xs font-medium">
        <Link href={`${more}#all-events`} className="text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1">
          See all <ArrowRight className="w-3.5 h-3.5" aria-hidden />
        </Link>
        {download && rows.length > 0 && (
          <a href={download} className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1">
            <Download className="w-3.5 h-3.5" aria-hidden /> Download list
          </a>
        )}
      </div>
    </section>
  );
}

function PageLink({ href, disabled, label, children }: { href: string; disabled: boolean; label: string; children: React.ReactNode }) {
  const cls = 'w-8 h-8 inline-flex items-center justify-center rounded-lg ring-1 ring-slate-200 bg-white';
  return disabled
    ? <span className={`${cls} opacity-40`} aria-disabled="true" aria-label={label}>{children}</span>
    : <Link href={href} aria-label={label} className={`${cls} hover:bg-slate-50 text-slate-700`}>{children}</Link>;
}

/** A column header that sorts the table; the active one is marked. */
/** What each sortable column of the event table means, shown on hover. */
const SORT_HELP: Record<string, string> = {
  Event: 'The event, its venue and date',
  Activated: 'When we started listing this event',
  'Orders sold': 'Orders for this event in the chosen period that went through',
  'Average order': 'Revenue from this event divided by its orders sold',
  Rejected: 'Orders for this event that we had to refuse',
  'Last order': 'When this event last had an order',
};

function SortTh({ label, by, sort, href, right, className = '' }: {
  label: string; by: ScoreSort; sort: ScoreSort; href: (c: Partial<Params>) => string; right?: boolean; className?: string;
}) {
  const on = sort === by;
  return (
    <th scope="col" title={SORT_HELP[label]} aria-sort={on ? 'descending' : 'none'} className={`px-4 py-2.5 whitespace-nowrap ${right ? 'text-right' : ''} ${className}`}>
      <Link href={href({ sort: by === 'sales' ? undefined : by, page: undefined })} title={SORT_HINT[by]}
        className={`inline-flex items-center gap-1 transition ${on ? 'text-indigo-700' : 'hover:text-slate-900'}`}>
        {label}<ChevronDown className={`w-3 h-3 ${on ? 'opacity-100' : 'opacity-0'}`} aria-hidden />
      </Link>
    </th>
  );
}
