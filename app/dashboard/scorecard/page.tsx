import Link from 'next/link';
import { Trophy, Search, ChevronLeft, ChevronRight, Download, Clock, TrendingUp, XCircle, CircleSlash, ArrowRight, Tag, ShoppingCart } from 'lucide-react';
import { loadScorecardData } from '@/lib/scorecardData';
import {
  scoreEvents, summarize, sortRows, filterRows, inView, saleSizes, periodOf, monthKey, totalsIn, monthly, VIEWS, SORTS,
  type ScoreRow, type ScoreSort, type ScoreView, type ScoreStatus,
} from '@/lib/scorecard';

/**
 * Event Scorecard — for every event we list: how much it sells since we started
 * listing it, which events have the most failed sales, and which have never
 * sold at all. Shown as counts, shares and averages rather than money totals,
 * so it reads at a glance. Server-rendered; the table's tab, search, sort and
 * page live in the URL.
 */
export const dynamic = 'force-dynamic';

type Params = { period?: string; view?: string; sort?: string; q?: string; page?: string };

const VIEW_LABEL: Record<ScoreView, string> = { all: 'All events', sold: 'Sold', never: 'Never sold', failed: 'Failed sales' };
const SORT_LABEL: Record<ScoreSort, string> = {
  sales: 'Most sales', average: 'Biggest average sale', money: 'Most money', failed: 'Most failed', listedLongest: 'Listed longest', soonest: 'Happening soonest', lastSale: 'Latest sale',
};
const STATUS: Record<ScoreStatus, { label: string; cls: string }> = {
  selling: { label: 'Selling now', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' },
  quiet: { label: 'Sold before', cls: 'bg-amber-50 text-amber-700 ring-amber-600/20' },
  never: { label: 'Never sold', cls: 'bg-rose-50 text-rose-700 ring-rose-600/20' },
  new: { label: 'New', cls: 'bg-slate-50 text-slate-600 ring-slate-500/20' },
};
const PAGE_SIZE = 50;

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');
const day = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso)) : '—';
const days = (n: number | null) => (n == null ? '—' : n === 1 ? '1 day' : `${num(n)} days`);
function ago(iso: string | null) {
  if (!iso) return 'never';
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}
function eventWhen(r: ScoreRow) {
  if (r.daysOut == null) return day(r.date);
  if (r.daysOut < 0) return `${day(r.date)} · played`;
  return `${day(r.date)} · ${r.daysOut === 0 ? 'today' : `in ${days(r.daysOut)}`}`;
}

export default async function ScorecardPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const data = await loadScorecardData();
  const period = periodOf(params.period);
  const all = scoreEvents(data.events, data.listingsByMappingId, data.orders, Date.now(), period);
  const s = summarize(all);
  // Every order in the period, events listed or not: the number the Orders page gives
  const total = totalsIn(data.orders, period.from, period.to);
  const months = monthly(data.orders, 6);
  const inPeriod = (o: { order_date?: string | Date | null }) => {
    const at = o.order_date ? new Date(o.order_date).getTime() : NaN;
    return at >= period.from && at < period.to;
  };

  const view: ScoreView = (VIEWS as string[]).includes(params.view ?? '') ? (params.view as ScoreView) : 'all';
  const sort: ScoreSort = (SORTS as string[]).includes(params.sort ?? '') ? (params.sort as ScoreSort) : 'sales';
  const q = (params.q ?? '').trim();
  const href = (change: Partial<Params>) => {
    const next: Params = { period: period.key === monthKey(Date.now()) ? undefined : period.key, view: view === 'all' ? undefined : view, sort: sort === 'sales' ? undefined : sort, q: q || undefined, ...change };
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
    return qs ? `/dashboard/scorecard?${qs}` : '/dashboard/scorecard';
  };

  const rows = sortRows(filterRows(all, { view, q }), sort);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(params.page) || 1));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const topSellers = sortRows(all.filter((r) => r.orders > 0), 'sales').slice(0, 6);
  const mostFailed = sortRows(all.filter((r) => r.failed > 0), 'failed').slice(0, 6);
  const neverSold = sortRows(all.filter((r) => r.status === 'never'), 'listedLongest').slice(0, 6);
  const share = (n: number) => (s.orders ? (n / s.orders) * 100 : 0);
  const pct = (n: number) => (n > 0 && n < 1 ? '<1%' : `${Math.round(n)}%`);
  // Sale sizes over the events we list, so they match everything else on the page
  const listed = new Set(data.events.map((e) => String(e.mapping_id)));
  const sizes = saleSizes(data.orders.filter((o) => listed.has(String(o.pos_event_id ?? '')) && inPeriod(o)));
  const thisMonth = months[0].key;
  const neverShare = s.listings ? (s.listingsNeverSold / s.listings) * 100 : 0;
  const syncedHoursAgo = data.ordersSyncedAt ? (Date.now() - data.ordersSyncedAt) / 3_600_000 : null;

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 flex items-center gap-2">
            <Trophy className="w-6 h-6 text-indigo-600" aria-hidden /> Event Scorecard
          </h1>
          <p className="text-sm text-slate-500 mt-1">How each event we list is selling. Showing: <span className="font-medium text-slate-700">{period.label}</span></p>
          <p className={`text-xs mt-2 inline-flex items-center gap-1.5 ${syncedHoursAgo == null || syncedHoursAgo >= 2 ? 'text-amber-700' : 'text-slate-400'}`}>
            <Clock className="w-3.5 h-3.5" aria-hidden />
            Sales {syncedHoursAgo == null ? 'not synced yet' : `synced ${syncedHoursAgo < 1 ? 'in the last hour' : `${Math.round(syncedHoursAgo)}h ago`}`}
            {' · '}listings counted {new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(data.at))}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Period" className="inline-flex rounded-lg bg-slate-100 p-1">
            {([['all', 'Since listed'], ['6m', 'Last 6 months'], ['3m', 'Last 3 months'], [thisMonth, 'This month']] as const).map(([k, label]) => (
              <Link key={k} href={href({ period: k === thisMonth ? undefined : k, page: undefined })} aria-current={period.key === k ? 'page' : undefined}
                className={`px-3 py-1.5 text-sm rounded-md whitespace-nowrap transition ${period.key === k ? 'bg-white text-slate-900 font-medium shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
                {label}
              </Link>
            ))}
          </nav>
          <a href={`/dashboard/scorecard/export${href({}).replace('/dashboard/scorecard', '')}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg bg-white ring-1 ring-slate-200 text-slate-700 hover:bg-slate-50 shadow-sm">
            <Download className="w-4 h-4" aria-hidden /> Export CSV
          </a>
        </div>
      </header>

      {/* The headline numbers: counts, averages and shares, not money totals */}
      <section aria-label="Summary" className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Stat icon={<ShoppingCart className="w-4 h-4" />} tone="text-indigo-600 bg-indigo-50" label="All orders" value={num(total.orders)}
          note="every order, as on the Orders page" />
        <Stat icon={<TrendingUp className="w-4 h-4" />} tone="text-emerald-600 bg-emerald-50" label="Sales on events we list" value={num(s.orders)}
          note={`on ${num(s.sold)} of our ${num(s.events)} events`} />
        <Stat icon={<Tag className="w-4 h-4" />} tone="text-sky-600 bg-sky-50" label="Average sale" value={money(s.avgSale)}
          note={`about ${s.orders ? (s.seats / s.orders).toFixed(1) : '0'} seats per sale`} />
        <Stat icon={<XCircle className="w-4 h-4" />} tone="text-rose-600 bg-rose-50" label="Sales that failed" value={`${s.failRate.toFixed(1)}%`}
          note={`${num(s.failed)} rejected`} />
        <Stat icon={<CircleSlash className="w-4 h-4" />} tone="text-amber-600 bg-amber-50" label="Never sold" value={num(s.never)}
          note={`events, holding ${Math.round(neverShare)}% of our listings`} />
      </section>

      {/* Month by month */}
      <section aria-label="Month by month" className="bg-white rounded-xl ring-1 ring-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 pt-4 pb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Month by month</h2>
          <p className="text-xs text-slate-500">Every order, all events. Pick a month to see it on the whole page.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <caption className="sr-only">Orders per month for the last six months</caption>
            <thead>
              <tr className="text-left text-xs font-medium text-slate-500 bg-slate-50/70">
                <th scope="col" className="px-4 py-2">Month</th>
                <th scope="col" className="px-4 py-2 w-1/3">Orders</th>
                <th scope="col" className="px-4 py-2 text-right whitespace-nowrap">Failed</th>
                <th scope="col" className="px-4 py-2 text-right whitespace-nowrap">Average sale</th>
                <th scope="col" className="px-4 py-2 text-right whitespace-nowrap">Seats per sale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {months.map((mo) => {
                const picked = period.key === mo.key;
                const most = Math.max(1, ...months.map((x) => x.orders));
                return (
                  <tr key={mo.key} className={picked ? 'bg-indigo-50/60' : 'hover:bg-slate-50/70'}>
                    <th scope="row" className="px-4 py-2.5 text-left font-medium whitespace-nowrap">
                      <Link href={href({ period: mo.key, page: undefined })} aria-current={picked ? 'page' : undefined}
                        className={picked ? 'text-indigo-700' : 'text-slate-800 hover:text-indigo-600'}>
                        {mo.label}
                      </Link>
                      {mo.current && <span className="ml-2 text-[11px] font-normal text-slate-400">so far</span>}
                    </th>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-3">
                        <span className="w-14 text-right tabular-nums font-semibold text-slate-900">{num(mo.orders)}</span>
                        <div className="flex-1 h-2 rounded-r-full bg-slate-100 overflow-hidden" aria-hidden>
                          <div className="h-full rounded-r-full bg-indigo-500" style={{ width: `${(mo.orders / most) * 100}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                      {mo.failed ? <><span className="text-rose-600">{num(mo.failed)}</span><span className="text-xs text-slate-400"> · {mo.failRate.toFixed(1)}%</span></> : <span className="text-slate-300">0</span>}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{mo.orders ? money(mo.avgSale) : '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{mo.orders ? mo.seatsPerSale.toFixed(1) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Big or small sales */}
      <section aria-label="Big or small sales" className="bg-white rounded-xl ring-1 ring-slate-200 shadow-sm p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Big or small sales</h2>
          <p className="text-xs text-slate-500">How many seats people buy at once, and what that sale is typically worth</p>
        </div>
        <div className="flex h-3 rounded-full overflow-hidden mt-3 bg-slate-100" role="img"
          aria-label={sizes.map((z) => `${z.label} ${pct(z.share)}`).join(', ')}>
          {sizes.map((z, i) => (
            <span key={z.key} className={`${['bg-sky-300', 'bg-sky-500', 'bg-indigo-600'][i]} border-r-2 border-white last:border-r-0`} style={{ width: `${z.share}%` }} />
          ))}
        </div>
        <dl className="grid grid-cols-3 gap-4 mt-3">
          {sizes.map((z, i) => (
            <div key={z.key}>
              <dt className="text-xs text-slate-500 flex items-center gap-1.5">
                <span aria-hidden className={`w-2.5 h-2.5 rounded-full ${['bg-sky-300', 'bg-sky-500', 'bg-indigo-600'][i]}`} />
                {z.label} · {z.seats}
              </dt>
              <dd className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">{pct(z.share)} <span className="text-sm font-normal text-slate-500">of sales</span></dd>
              <dd className="text-xs text-slate-500 tabular-nums">typically {money(z.avgSale)} a sale</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* The three lists that answer the questions */}
      <div className="grid lg:grid-cols-3 gap-4">
        <Highlight title="Top selling events" subtitle={`Their share of our sales · ${period.key === 'all' ? 'since listed' : period.label}`} more={href({ view: 'sold', sort: undefined, page: undefined })}
          empty="No sales yet." rows={topSellers}
          line={(r) => `${num(r.orders)} sale${r.orders === 1 ? '' : 's'} · ${money(r.avgSale)} average · listed ${days(r.daysActive)}`}
          value={(r) => <span className="text-slate-900">{pct(share(r.orders))}</span>}
          bar={(r) => r.orders / (topSellers[0]?.orders || 1)} barCls="bg-emerald-500" />
        <Highlight title="Most failed sales" subtitle={`Rejected · ${period.key === 'all' ? 'since listed' : period.label}`} more={href({ view: 'failed', sort: 'failed', page: undefined })}
          empty="No failed sales." rows={mostFailed}
          line={(r) => `${r.failed} of ${r.orders + r.failed} sales failed`}
          value={(r) => <span className="text-rose-600">{Math.round(r.failRate)}% failed</span>}
          bar={(r) => r.failed / (mostFailed[0]?.failed || 1)} barCls="bg-rose-500" />
        <Highlight title="Never sold" subtitle="Listed the longest without one sale" more={href({ view: 'never', sort: 'listedLongest', page: undefined })}
          empty="Every event has sold at least once." rows={neverSold}
          line={(r) => `since ${day(r.addedAt)} · ${num(r.listings)} listings`}
          value={(r) => <span className="text-amber-700">{days(r.daysActive)}</span>}
          bar={(r) => (r.daysActive ?? 0) / (neverSold[0]?.daysActive || 1)} barCls="bg-amber-400" />
      </div>

      {/* Every event */}
      <section aria-label="Every event" className="bg-white rounded-xl ring-1 ring-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 pt-4 flex flex-wrap items-center justify-between gap-3">
          <nav aria-label="Show" className="inline-flex rounded-lg bg-slate-100 p-1">
            {VIEWS.map((v) => {
              const active = view === v;
              return (
                <Link key={v} href={href({ view: v === 'all' ? undefined : v, page: undefined })} aria-current={active ? 'page' : undefined}
                  className={`px-3 py-1.5 text-sm rounded-md whitespace-nowrap transition ${active ? 'bg-white text-slate-900 font-medium shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
                  {VIEW_LABEL[v]} <span className="ml-1 text-xs text-slate-400 tabular-nums">{num(all.filter((r) => inView(r, v)).length)}</span>
                </Link>
              );
            })}
          </nav>
          <form action="/dashboard/scorecard" className="relative w-full sm:w-72">
            {period.key !== monthKey(Date.now()) && <input type="hidden" name="period" value={period.key} />}
            {view !== 'all' && <input type="hidden" name="view" value={view} />}
            {sort !== 'sales' && <input type="hidden" name="sort" value={sort} />}
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden />
            <label htmlFor="scorecard-q" className="sr-only">Search events</label>
            <input id="scorecard-q" name="q" defaultValue={q} placeholder="Search event or venue"
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg ring-1 ring-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </form>
        </div>

        <nav aria-label="Sort" className="px-4 pt-3 pb-3 flex flex-wrap items-center gap-1.5 border-b border-slate-100">
          <span className="text-xs text-slate-400 mr-1">Sort by</span>
          {SORTS.map((o) => (
            <Link key={o} href={href({ sort: o === 'sales' ? undefined : o, page: undefined })} aria-current={sort === o ? 'page' : undefined}
              className={`px-2.5 py-1 text-xs rounded-full whitespace-nowrap transition ${sort === o ? 'bg-indigo-600 text-white font-medium' : 'text-slate-600 hover:bg-slate-100'}`}>
              {SORT_LABEL[o]}
            </Link>
          ))}
        </nav>

        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <caption className="sr-only">Events with their sales since listed</caption>
            <thead>
              <tr className="text-left text-xs font-medium text-slate-500 bg-slate-50/70">
                <th scope="col" className="px-4 py-2.5">Event</th>
                <th scope="col" className="px-4 py-2.5 whitespace-nowrap">Listed since</th>
                <th scope="col" className="px-4 py-2.5 text-right">Sales</th>
                <th scope="col" className="px-4 py-2.5 text-right whitespace-nowrap">Share of sales</th>
                <th scope="col" className="px-4 py-2.5 text-right whitespace-nowrap">Average sale</th>
                <th scope="col" className="px-4 py-2.5 text-right whitespace-nowrap">Seats per sale</th>
                <th scope="col" className="px-4 py-2.5 text-right">Failed</th>
                <th scope="col" className="px-4 py-2.5 whitespace-nowrap">Last sale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 max-w-md">
                    <div className="flex items-center gap-2 min-w-0">
                      <Link href={`/dashboard/scorecard/${r.id}`} className="font-medium text-slate-900 hover:text-indigo-600 truncate">{r.name || 'Unnamed event'}</Link>
                      <span className={`shrink-0 text-[11px] font-medium px-1.5 py-0.5 rounded-md ring-1 ring-inset ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">{[r.type, r.venue, eventWhen(r)].filter(Boolean).join(' · ')}</p>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className="text-slate-700">{day(r.addedAt)}</span>
                    <p className="text-xs text-slate-400">{days(r.daysActive)}</p>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium text-slate-900">{r.orders ? num(r.orders) : <span className="text-slate-300">0</span>}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{r.orders ? pct(share(r.orders)) : <span className="text-slate-300">—</span>}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-900">{r.orders ? money(r.avgSale) : <span className="text-slate-300">—</span>}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{r.orders ? (r.seats / r.orders).toFixed(1) : <span className="text-slate-300">—</span>}</td>
                  <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                    {r.failed
                      ? <><span className="text-rose-600 font-medium">{r.failed}</span><span className="text-xs text-slate-400"> · {Math.round(r.failRate)}%</span></>
                      : <span className="text-slate-300">0</span>}
                  </td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{ago(r.lastOrderAt)}</td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-12 text-center text-sm text-slate-500">No events match.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-100 text-xs text-slate-500">
          <p>{rows.length === 0 ? 'No events' : `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, rows.length)} of ${num(rows.length)}`}</p>
          {pages > 1 && (
            <div className="flex items-center gap-2">
              <PageLink href={href({ page: String(page - 1) })} disabled={page <= 1}><ChevronLeft className="w-4 h-4" aria-hidden /> Previous</PageLink>
              <span>Page {page} of {pages}</span>
              <PageLink href={href({ page: String(page + 1) })} disabled={page >= pages}>Next <ChevronRight className="w-4 h-4" aria-hidden /></PageLink>
            </div>
          )}
        </div>
      </section>

      <p className="text-xs text-slate-400">
        &ldquo;All orders&rdquo; and &ldquo;Month by month&rdquo; count every order, like the Orders page. Everything else counts only events we list today, so it is smaller.
        &ldquo;Never sold&rdquo; always means no sale since the event was listed, whatever period is picked. Failed sales are rejected or undelivered orders and are left out of
        sales and averages. Months run in UTC.
      </p>
    </div>
  );
}

function Stat({ icon, tone, label, value, note }: { icon: React.ReactNode; tone: string; label: string; value: string; note: string }) {
  return (
    <div className="bg-white rounded-xl ring-1 ring-slate-200 shadow-sm p-4">
      <div className="flex items-center gap-2">
        <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${tone}`} aria-hidden>{icon}</span>
        <p className="text-sm text-slate-500">{label}</p>
      </div>
      <p className="text-2xl font-semibold text-slate-900 mt-3 tabular-nums tracking-tight">{value}</p>
      <p className="text-xs text-slate-500 mt-1">{note}</p>
    </div>
  );
}

function Highlight({
  title, subtitle, more, empty, rows, line, value, bar, barCls,
}: {
  title: string; subtitle: string; more: string; empty: string; rows: ScoreRow[];
  line: (r: ScoreRow) => string; value: (r: ScoreRow) => React.ReactNode; bar: (r: ScoreRow) => number; barCls: string;
}) {
  return (
    <section aria-label={title} className="bg-white rounded-xl ring-1 ring-slate-200 shadow-sm flex flex-col">
      <div className="px-4 pt-4 pb-2">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        <p className="text-xs text-slate-500">{subtitle}</p>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-sm text-slate-500 flex-1">{empty}</p>
      ) : (
        <ol className="px-4 flex-1">
          {rows.map((r, i) => (
            <li key={r.id} className="py-2.5 border-b border-slate-100 last:border-0">
              <div className="flex items-baseline gap-3">
                <span className="w-4 text-xs text-slate-400 tabular-nums shrink-0">{i + 1}</span>
                <Link href={`/dashboard/scorecard/${r.id}`} className="text-sm font-medium text-slate-800 hover:text-indigo-600 truncate flex-1 min-w-0">{r.name}</Link>
                <span className="text-sm font-semibold tabular-nums shrink-0">{value(r)}</span>
              </div>
              <div className="pl-7 mt-1">
                <p className="text-xs text-slate-500 truncate">{line(r)}</p>
                <div className="h-1 rounded-full bg-slate-100 mt-1.5 overflow-hidden" aria-hidden>
                  <div className={`h-full rounded-full ${barCls}`} style={{ width: `${Math.max(4, bar(r) * 100)}%` }} />
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      <Link href={more} className="px-4 py-3 border-t border-slate-100 text-xs font-medium text-indigo-600 hover:text-indigo-700 inline-flex items-center gap-1">
        See all <ArrowRight className="w-3.5 h-3.5" aria-hidden />
      </Link>
    </section>
  );
}

function PageLink({ href, disabled, children }: { href: string; disabled: boolean; children: React.ReactNode }) {
  const cls = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg ring-1 ring-slate-200 bg-white';
  return disabled
    ? <span className={`${cls} opacity-40`} aria-disabled="true">{children}</span>
    : <Link href={href} className={`${cls} hover:bg-slate-50`}>{children}</Link>;
}
