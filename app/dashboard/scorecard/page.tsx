import Link from 'next/link';
import {
  Trophy, Search, ChevronLeft, ChevronRight, Download, Lightbulb, ArrowRight, HelpCircle, CheckCircle2, AlertTriangle, ArrowUp, ArrowDown, Minus, Clock,
} from 'lucide-react';
import SalesTrend from './SalesTrend';
import { loadScorecardData } from '@/lib/scorecardData';
import {
  scoreEvents, summarize, sortRows, filterRows, byType, byTiming, byLevel, byMarketplace, insights, periodOf, advise, outOfTen, speedWords,
  kpis, salesSeries, bucketDays, PERIODS, NEW_EVENT_DAYS, TREND_WEEKS,
  type ScoreRow, type ScoreSort, type ScoreStatus, type Breakdown, type AdviceKey, type Kpi,
} from '@/lib/scorecard';

/**
 * Event Scorecard — which events earn their place, and where sales come from.
 * Server-rendered; view, period, filters, sort and page live in the URL so any
 * view can be linked to and refreshed.
 */
export const dynamic = 'force-dynamic';

type Params = { view?: string; days?: string; status?: string; advice?: string; type?: string; sort?: string; q?: string; page?: string };

const STATUS_ORDER: ScoreStatus[] = ['selling', 'quiet', 'never', 'new'];
const statusMeta = (days: number): Record<ScoreStatus, { label: string; pill: string; dot: string; bar: string; hint: string }> => ({
  selling: { label: 'Earning', pill: 'bg-green-100 text-green-800', dot: 'bg-green-500', bar: 'bg-green-500', hint: `Sold at least once in the last ${days} days` },
  quiet: { label: 'Slowed down', pill: 'bg-amber-100 text-amber-800', dot: 'bg-amber-500', bar: 'bg-amber-400', hint: `Sold before, but nothing in the last ${days} days` },
  never: { label: 'Never sold', pill: 'bg-red-100 text-red-700', dot: 'bg-red-500', bar: 'bg-red-400', hint: 'Not one sale since we started listing it' },
  new: { label: 'New', pill: 'bg-slate-100 text-slate-600', dot: 'bg-slate-400', bar: 'bg-slate-300', hint: `Added in the last ${NEW_EVENT_DAYS} days, too early to judge` },
});
const ADVICE: Record<AdviceKey, { label: string; pill: string }> = {
  keep: { label: 'Keep', pill: 'bg-green-100 text-green-800' },
  watch: { label: 'Watch', pill: 'bg-amber-100 text-amber-800' },
  pause: { label: 'Pause until closer', pill: 'bg-orange-100 text-orange-800' },
  stop: { label: 'Consider stopping', pill: 'bg-red-100 text-red-700' },
  wait: { label: 'Give it time', pill: 'bg-slate-100 text-slate-600' },
  new: { label: 'Too new to judge', pill: 'bg-slate-100 text-slate-600' },
};
const ADVICE_ORDER: AdviceKey[] = ['stop', 'pause', 'watch', 'wait', 'keep', 'new'];
const VIEWS = [
  { value: 'events', label: 'Every event' },
  { value: 'types', label: 'What kind sells' },
  { value: 'timing', label: 'When people buy' },
  { value: 'levels', label: 'Which seats sell' },
  { value: 'marketplaces', label: 'Where it sells' },
] as const;
type View = (typeof VIEWS)[number]['value'];
const PAGE_SIZE = 60;

// Two series, validated to stay apart for colour-blind readers.
const LISTED = '#2a78d6';
const SOLD = '#eb6834';

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');
const day = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso)) : '—';
function ago(iso: string | null) {
  if (!iso) return 'never';
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}
const periodLabel = (days: number) => (days === 365 ? '12 months' : `${days} days`);

export default async function ScorecardPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const data = await loadScorecardData();
  const days = periodOf(params.days);
  const all = scoreEvents(data.events, data.listingsByMappingId, data.orders, Date.now(), days);
  const summary = summarize(all);
  const STATUS = statusMeta(days);

  const view: View = VIEWS.some((v) => v.value === params.view) ? (params.view as View) : 'events';
  const status = (STATUS_ORDER as string[]).includes(params.status ?? '') ? (params.status as ScoreStatus) : null;
  const SORTS: Array<{ value: ScoreSort; label: string }> = [
    { value: 'revenue', label: 'Most money' },
    { value: 'recent', label: `Most in last ${periodLabel(days)}` },
    { value: 'efficiency', label: 'Best for its size' },
    { value: 'listings', label: 'Biggest' },
    { value: 'soonest', label: 'Happening soonest' },
    { value: 'lastSale', label: 'Sold most recently' },
    { value: 'worst', label: 'Worst first' },
  ];
  const sort = SORTS.some((s) => s.value === params.sort) ? (params.sort as ScoreSort) : 'revenue';
  const q = (params.q ?? '').trim();
  const types = [...new Set(all.map((r) => r.type))].sort();
  const type = types.includes(params.type ?? '') ? params.type! : null;
  const advice = (ADVICE_ORDER as string[]).includes(params.advice ?? '') ? (params.advice as AdviceKey) : null;

  const periodOrders = data.orders.filter((o) => o.order_date && new Date(o.order_date).getTime() >= Date.now() - days * 86_400_000);
  const typeRows = byType(all);
  const timingRows = byTiming(all, periodOrders);
  const findings = insights(all, typeRows, timingRows);
  const k = kpis(data.orders, data.events, days);
  const trend = salesSeries(data.orders, days);
  // How concentrated the money is: the share the top events bring, on events listed now.
  const byMoney = [...all].sort((a, b) => b.revenueRecent - a.revenueRecent);
  const concentration = [1, 5, 10, 25].map((n) => ({
    n, share: summary.revenueRecent ? (byMoney.slice(0, n).reduce((t, r) => t + r.revenueRecent, 0) / summary.revenueRecent) * 100 : 0,
  }));
  const syncedHoursAgo = data.ordersSyncedAt ? (Date.now() - data.ordersSyncedAt) / 3_600_000 : null;

  const href = (change: Partial<Params>) => {
    const next: Params = {
      view: view === 'events' ? undefined : view, days: days === 30 ? undefined : String(days),
      status: status ?? undefined, advice: advice ?? undefined, type: type ?? undefined, sort: sort === 'revenue' ? undefined : sort, q: q || undefined, ...change,
    };
    const qs = new URLSearchParams(Object.entries(next).filter(([, v]) => v) as [string, string][]).toString();
    return qs ? `/dashboard/scorecard?${qs}` : '/dashboard/scorecard';
  };
  const exportHref = href({}).replace('/dashboard/scorecard', '/dashboard/scorecard/export');

  const listingsBy = (s: ScoreStatus) => all.filter((r) => r.status === s).reduce((sum, r) => sum + r.listings, 0);
  const share = (n: number) => (summary.listings ? (n / summary.listings) * 100 : 0);
  const earningShare = share(listingsBy('selling'));

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Trophy className="w-6 h-6 text-purple-600" /> Event Scorecard
          </h1>
          <p className="text-sm text-slate-500 mt-1">Are the events we list actually selling? This page answers that in plain numbers.</p>
          <p className={`text-xs mt-1.5 inline-flex items-center gap-1.5 ${syncedHoursAgo == null || syncedHoursAgo >= 2 ? 'text-amber-700' : 'text-slate-500'}`}>
            <Clock className="w-3.5 h-3.5" aria-hidden />
            Sales up to {syncedHoursAgo == null ? 'no sync yet' : syncedHoursAgo < 1 ? 'the last hour' : `${Math.round(syncedHoursAgo)} hour${Math.round(syncedHoursAgo) === 1 ? '' : 's'} ago`}
            {' · '}listings counted {new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(data.at))}
            {syncedHoursAgo != null && syncedHoursAgo >= 2 && <> · <Link href="/dashboard/orders" className="font-semibold underline underline-offset-2">sync now</Link></>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Period" className="flex rounded-lg overflow-hidden border border-slate-200 bg-white">
            {PERIODS.map((p) => (
              <Seg key={p} href={href({ days: p === 30 ? undefined : String(p), page: undefined })} active={days === p}>{periodLabel(p)}</Seg>
            ))}
          </nav>
          <a href={exportHref} className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">
            <Download className="w-4 h-4" /> Export CSV
          </a>
        </div>
      </header>

      {/* The answer in one sentence */}
      <section aria-label="In short" className={`rounded-xl border p-5 flex items-start gap-4 ${earningShare >= 50 ? 'border-green-200 bg-green-50/70' : 'border-amber-200 bg-amber-50/70'}`}>
        {earningShare >= 50
          ? <CheckCircle2 className="w-7 h-7 shrink-0 text-green-600" aria-hidden />
          : <AlertTriangle className="w-7 h-7 shrink-0 text-amber-600" aria-hidden />}
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            {earningShare >= 50 ? 'Most of what we list is earning.' : 'Most of what we list is not earning.'}
          </h2>
          <p className="text-sm text-slate-700 mt-1 leading-relaxed max-w-4xl">
            We made <strong>{money(k.revenue.current)}</strong> in the last {periodLabel(days)}. <strong>{money(summary.revenueRecent)}</strong> of it came from events we are still listing;
            the rest from events that have already been played. Of the <strong>{num(summary.events)} events</strong> we list now, <strong>{num(summary.selling)}</strong> sold
            at least one ticket in that time, and <strong>{num(summary.never)}</strong> have never sold anything. Those hold <strong>{outOfTen(share(summary.listingsNeverSold))}</strong> of all the tickets we list.
          </p>
        </div>
      </section>

      {/* Headline numbers, each against the period before */}
      <section aria-label="Headline numbers" className="grid grid-cols-2 lg:grid-cols-5 gap-px rounded-xl overflow-hidden border border-slate-200 bg-slate-200">
        <KpiCard label="Money made" value={money(k.revenue.current)} kpi={k.revenue} days={days} format={money} />
        <KpiCard label="Sales" value={num(k.orders.current)} kpi={k.orders} days={days} format={num} />
        <KpiCard label="Typical sale" value={money(k.average.current)} kpi={k.average} days={days} format={money} />
        <KpiCard label="Failed sales" value={`${k.failRate.current.toFixed(1)}%`} kpi={k.failRate} days={days}
          format={(v) => `${v.toFixed(1)}%`} lowerIsBetter hint="of sales we could not deliver" />
        <div className="bg-white p-4">
          <p className="text-xs font-medium text-slate-500">Events earning</p>
          <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{num(summary.selling)}</p>
          <p className="text-xs text-slate-500 mt-1.5">of {num(summary.events)} we list now</p>
          <p className="text-[11px] text-slate-400 mt-1">No comparison: most of today&apos;s events were not on sale a period ago</p>
        </div>
      </section>

      <div className="grid lg:grid-cols-3 gap-4">
        <section aria-label="Money made over time" className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-800">
              Money made per {bucketDays(days) === 1 ? 'day' : bucketDays(days) === 7 ? 'week' : 'month'}
            </h2>
            <p className="text-xs text-slate-500">Last {periodLabel(days)}, every event including ones already played</p>
          </div>
          <div className="mt-3"><SalesTrend buckets={trend} stepDays={bucketDays(days)} /></div>
        </section>

        <section aria-label="How concentrated the money is" className="bg-white rounded-xl border border-slate-200 p-5">
          <h2 className="text-sm font-semibold text-slate-800">How much depends on a few events</h2>
          <p className="text-xs text-slate-500 mt-0.5">Share of the last {periodLabel(days)}&apos;s money from our best events</p>
          <ul className="mt-4 space-y-3.5">
            {concentration.map((c) => (
              <li key={c.n}>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-slate-700">Top {c.n} event{c.n === 1 ? '' : 's'}</span>
                  <span className="font-semibold text-slate-900 tabular-nums">{Math.round(c.share)}%</span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 mt-1 overflow-hidden" aria-hidden>
                  <div className="h-full rounded-r-full" style={{ width: `${c.share}%`, background: '#2a78d6' }} />
                </div>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500 mt-4 leading-relaxed">
            {concentration[2].share >= 50
              ? `Our best 10 events bring ${outOfTen(concentration[2].share)} of the money. Losing one of them hurts far more than losing a hundred of the rest.`
              : 'The money is spread across many events, so no single one is critical.'}
          </p>
        </section>
      </div>

      <div className="grid lg:grid-cols-5 gap-4">
        {/* What it means, and what to do */}
        <section aria-label="What this means" className="lg:col-span-3 bg-white rounded-xl border border-slate-200 p-5">
          <h2 className="text-sm font-semibold text-slate-800 flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-amber-500" /> What this means, and what to do
          </h2>
          {findings.length === 0 ? (
            <p className="text-sm text-slate-500 mt-3">Nothing unusual in this period.</p>
          ) : (
            <ol className="mt-3 space-y-3">
              {findings.map((f, i) => (
                <li key={f.text} className="flex gap-3">
                  <span aria-hidden className="w-6 h-6 rounded-full bg-purple-100 text-purple-700 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
                  <div>
                    <p className="text-sm font-medium text-slate-800 leading-relaxed">{f.text}</p>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {f.action}{' '}
                      {f.view && (
                        <Link
                          href={f.view === 'never' ? href({ view: undefined, status: 'never', sort: 'listings', page: undefined }) : href({ view: f.view, page: undefined })}
                          className="font-semibold text-purple-700 hover:underline whitespace-nowrap"
                        >
                          Show me <ArrowRight className="w-3.5 h-3.5 inline" aria-hidden />
                        </Link>
                      )}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        {/* Where the inventory sits */}
        <section aria-label="Where the listings sit" className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5">
          <h2 className="text-sm font-semibold text-slate-800">Where our listings are</h2>
          <p className="text-xs text-slate-500 mt-0.5">Out of everything we list, how much is on events that sell</p>
          <div className="flex h-3 rounded-full overflow-hidden mt-4 bg-slate-100" role="img"
            aria-label={STATUS_ORDER.map((s) => `${STATUS[s].label} ${share(listingsBy(s)).toFixed(0)}%`).join(', ')}>
            {STATUS_ORDER.map((s) => (
              <span key={s} className={`${STATUS[s].bar} border-r-2 border-white last:border-r-0`} style={{ width: `${share(listingsBy(s))}%` }} />
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 mt-4">
            {STATUS_ORDER.map((s) => (
              <div key={s} className="flex items-start gap-2">
                <span aria-hidden className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${STATUS[s].dot}`} />
                <div>
                  <dt className="text-xs font-medium text-slate-700">{STATUS[s].label}</dt>
                  <dd className="text-xs text-slate-500">
                    <span className="font-semibold text-slate-800 tabular-nums">{share(listingsBy(s)).toFixed(0)}%</span> · {num(all.filter((r) => r.status === s).length)} events
                  </dd>
                </div>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <details className="bg-white rounded-xl border border-slate-200 group">
        <summary className="px-5 py-3.5 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden flex items-center gap-2 text-sm font-semibold text-slate-700">
          <HelpCircle className="w-4 h-4 text-slate-400" /> How to read this page
        </summary>
        <dl className="px-5 pb-5 grid md:grid-cols-2 gap-x-8 gap-y-3 text-sm">
          {[
            ['Listing', 'One group of seats we offer for sale, for example 4 seats together in one row. An event can have thousands.'],
            ['Earning', `The event sold at least one ticket in the last ${periodLabel(days)}.`],
            ['Slowed down', `It has sold before, but nothing in the last ${periodLabel(days)}.`],
            ['Never sold', 'Not one sale since we started listing it. We still pay to keep it listed.'],
            ['Active since', 'The day we started listing the event. It cannot have sales before that day.'],
            ['What to do', 'A suggestion worked out from the numbers. It does not know about a big game or a sale about to start, so use your own judgement.'],
            ['Failed sale', 'Someone bought from us but we could not deliver the tickets. It is not counted as money made.'],
            ['Faster than average', 'Compared with everything we list together. "3 times faster" means the same number of listings brings 3 times the sales.'],
          ].map(([term, meaning]) => (
            <div key={term}>
              <dt className="font-semibold text-slate-800">{term}</dt>
              <dd className="text-slate-600 leading-relaxed">{meaning}</dd>
            </div>
          ))}
        </dl>
      </details>

      {/* Views */}
      <nav aria-label="View" className="flex flex-wrap items-center gap-1 border-b border-slate-200">
        {VIEWS.map((v) => (
          <Link key={v.value} href={href({ view: v.value === 'events' ? undefined : v.value, page: undefined })}
            aria-current={view === v.value ? 'page' : undefined}
            className={`px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px transition-colors ${
              view === v.value ? 'border-purple-600 text-purple-700' : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'
            }`}>
            {v.label}
          </Link>
        ))}
      </nav>

      {view === 'events' && (
        <EventsView
          rows={sortRows(filterRows(all, { status, type, q, advice }, days), sort)}
          all={all} STATUS={STATUS} status={status} advice={advice} type={type} types={types} sort={sort} SORTS={SORTS} q={q}
          page={Number(params.page) || 1} days={days} href={href}
        />
      )}
      {view === 'types' && (
        <BreakdownTable
          title="What kind of event sells" groupLabel="Kind of event" rows={typeRows} showEvents days={days} subject={(k) => `${k} events`}
          note={`The events we list now, grouped by kind. Sales are for the last ${periodLabel(days)}.`}
          linkFor={(k) => href({ view: undefined, type: k, page: undefined })}
        />
      )}
      {view === 'timing' && (
        <BreakdownTable
          title="When people buy, compared with what we list" groupLabel="How close to the event" rows={timingRows} days={days} keepOrder
          subject={(k) => (k === 'Over a month' ? 'Events more than a month away' : `Events ${k} away`)}
          note={`Blue is how much of our listings are for events that far away. Orange is how much of our sales happened that close to the event (last ${periodLabel(days)}).`}
        />
      )}
      {view === 'levels' && (
        <BreakdownTable
          title="Which seats sell" groupLabel="Part of the venue" rows={byLevel(data.listingsBySection, periodOrders)} days={days} subject={(k) => `${k} seats`}
          note={`Worked out from the section number: section 127 is in the 100 level, C204 in the 200 level. Sales are for the last ${periodLabel(days)}.`}
        />
      )}
      {view === 'marketplaces' && (
        <BreakdownTable
          title="Where our tickets sell" groupLabel="Website" rows={byMarketplace(periodOrders)} days={days} ordersOnly
          note={`Every sale in the last ${periodLabel(days)}, by the website the buyer used. We send the same listings to all of them.`}
        />
      )}

      <SyncNote at={data.ordersSyncedAt} />

      <p className="text-xs text-slate-400">
        Money made counts sales we delivered or are still delivering; failed sales are shown separately.
        Only events we list today appear here, and each one&apos;s history starts on its &ldquo;active since&rdquo; date. Counted{' '}
        {new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(data.at))}, refreshed every 5 minutes.
      </p>
    </div>
  );
}

/* ─────────────────────────── events table ───────────────────────────────── */

function EventsView({
  rows, all, STATUS, status, advice, type, types, sort, SORTS, q, page: wanted, days, href,
}: {
  rows: ScoreRow[]; all: ScoreRow[]; STATUS: ReturnType<typeof statusMeta>; status: ScoreStatus | null; advice: AdviceKey | null; type: string | null; types: string[];
  sort: ScoreSort; SORTS: Array<{ value: ScoreSort; label: string }>; q: string; page: number; days: number;
  href: (change: Partial<Params>) => string;
}) {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, wanted));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const topRevenue = Math.max(1, ...shown.map((r) => r.revenue));

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label="Status" className="flex rounded-lg overflow-hidden border border-slate-200 bg-white">
          <Seg href={href({ status: undefined, page: undefined })} active={!status}>All <Count n={all.length} /></Seg>
          {STATUS_ORDER.map((s) => (
            <Seg key={s} href={href({ status: s, page: undefined })} active={status === s} title={STATUS[s].hint}>
              {STATUS[s].label} <Count n={all.filter((r) => r.status === s).length} />
            </Seg>
          ))}
        </nav>
        <form action="/dashboard/scorecard" className="relative flex-1 min-w-[220px] max-w-sm">
          {days !== 30 && <input type="hidden" name="days" value={days} />}
          {status && <input type="hidden" name="status" value={status} />}
          {advice && <input type="hidden" name="advice" value={advice} />}
          {type && <input type="hidden" name="type" value={type} />}
          {sort !== 'revenue' && <input type="hidden" name="sort" value={sort} />}
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden />
          <label htmlFor="scorecard-q" className="sr-only">Search events</label>
          <input id="scorecard-q" name="q" defaultValue={q} placeholder="Search event or venue…"
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-purple-200" />
        </form>
      </div>

      <nav aria-label="What to do" className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-slate-500 mr-1">What to do</span>
        <Chip href={href({ advice: undefined, page: undefined })} active={!advice}>Any</Chip>
        {ADVICE_ORDER.map((a) => (
          <Chip key={a} href={href({ advice: a, page: undefined })} active={advice === a}>
            {ADVICE[a].label} <Count n={all.filter((r) => advise(r, days).key === a).length} />
          </Chip>
        ))}
      </nav>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Event type" className="flex flex-wrap items-center gap-1.5">
          <Chip href={href({ type: undefined, page: undefined })} active={!type}>All kinds</Chip>
          {types.map((t) => <Chip key={t} href={href({ type: t, page: undefined })} active={type === t}>{t}</Chip>)}
        </nav>
        <nav aria-label="Sort" className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-500 mr-1">Sort</span>
          {SORTS.map((s) => (
            <Chip key={s.value} href={href({ sort: s.value === 'revenue' ? undefined : s.value, page: undefined })} active={sort === s.value}>{s.label}</Chip>
          ))}
        </nav>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <caption className="sr-only">Active events with their listings, orders and revenue</caption>
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <th scope="col" className="px-4 py-3">Event</th>
                <th scope="col" className="px-4 py-3">What to do</th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">Listed</th>
                <th scope="col" className="px-4 py-3 text-right">Sales</th>
                <th scope="col" className="px-4 py-3 whitespace-nowrap">Sales, last {TREND_WEEKS} weeks</th>
                <th scope="col" className="px-4 py-3 w-48 whitespace-nowrap">Money made</th>
                <th scope="col" className="px-4 py-3 whitespace-nowrap">Last sale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((r) => (
                <tr key={r.id} className="align-top hover:bg-slate-50/60">
                  <td className="px-4 py-3 max-w-md">
                    <Link href={`/dashboard/scorecard/${r.id}`} className="font-semibold text-slate-800 hover:text-purple-700 line-clamp-1">
                      {r.name || 'Unnamed event'}
                    </Link>
                    <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-slate-600">{r.type}</span>
                      <span>{day(r.date)}</span>
                      {r.daysOut != null && (
                        <span className={`px-1.5 py-0.5 rounded font-medium ${r.daysOut >= 0 && r.daysOut <= 6 ? 'bg-purple-100 text-purple-700' : 'bg-slate-100 text-slate-600'}`}>
                          {r.daysOut < 0 ? 'passed' : r.daysOut === 0 ? 'today' : `in ${r.daysOut} day${r.daysOut === 1 ? '' : 's'}`}
                        </span>
                      )}
                      {r.markup != null && <span>{r.markup}% markup</span>}
                      {r.addedAt && <span title="When the event was added and scraping began">active since {day(r.addedAt)} ({r.daysActive} day{r.daysActive === 1 ? '' : 's'})</span>}
                    </p>
                    {r.sections.length > 0 && (
                      <p className="text-xs text-slate-500 mt-1.5 flex flex-wrap items-center gap-1">
                        <span className="text-slate-400">Sold in sections</span>
                        {r.sections.slice(0, 6).map((s) => (
                          <span key={s.section} className="px-1.5 py-0.5 rounded bg-green-50 text-green-800 border border-green-100 tabular-nums" title={money(s.revenue)}>
                            {s.section}{s.orders > 1 ? ` ×${s.orders}` : ''}
                          </span>
                        ))}
                        {r.sections.length > 6 && <span className="text-slate-400">+{r.sections.length - 6} more</span>}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 max-w-[15rem]">
                    <span className={`inline-flex items-center text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap ${ADVICE[advise(r, days).key].pill}`}>
                      {advise(r, days).label}
                    </span>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">{advise(r, days).reason}</p>
                    <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1" title={STATUS[r.status].hint}>
                      <span aria-hidden className={`w-1.5 h-1.5 rounded-full ${STATUS[r.status].dot}`} />{STATUS[r.status].label}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-700">{num(r.listings)}</td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    <span className="font-semibold text-slate-800">{num(r.orders)}</span>
                    <p className="text-xs text-slate-500 whitespace-nowrap">
                      {r.ordersRecent} lately{r.failed > 0 && <span className="text-red-600"> · {r.failed} failed</span>}
                    </p>
                  </td>
                  <td className="px-4 py-3"><Spark values={r.trend} /></td>
                  <td className="px-4 py-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-slate-800 tabular-nums">{money(r.revenue)}</span>
                      {r.avgOrder > 0 && <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">{money(r.avgOrder)} a sale</span>}
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 mt-1.5 overflow-hidden" aria-hidden>
                      <div className="h-full rounded-full bg-purple-500" style={{ width: `${(r.revenue / topRevenue) * 100}%` }} />
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{ago(r.lastOrderAt)}</td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">No events match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 bg-slate-50 text-xs text-slate-600">
          <p>{rows.length === 0 ? 'No events' : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, rows.length)} of ${num(rows.length)} events`}</p>
          {pages > 1 && (
            <div className="flex items-center gap-2">
              <PageLink href={href({ page: String(page - 1) })} disabled={page <= 1}><ChevronLeft className="w-4 h-4" /> Previous</PageLink>
              <span>Page {page} of {pages}</span>
              <PageLink href={href({ page: String(page + 1) })} disabled={page >= pages}>Next <ChevronRight className="w-4 h-4" /></PageLink>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/* ─────────────────────────── breakdown table ────────────────────────────── */

function BreakdownTable({
  title, groupLabel, rows, note, days, showEvents, ordersOnly, linkFor, subject = (key) => key,
}: {
  /** How a group is named in a sentence: "NFL" becomes "NFL events". */
  subject?: (key: string) => string;
  title: string; groupLabel: string; rows: Breakdown[]; note: string; days: number;
  showEvents?: boolean; ordersOnly?: boolean; /** Rows arrive in a meaningful order already. */ keepOrder?: boolean; linkFor?: (key: string) => string;
}) {
  const list = rows;
  const top = Math.max(1, ...list.map((r) => Math.max(r.listingShare, r.orderShare)));
  // The headline: who sells fastest and slowest, or who sells most when there is nothing to compare with.
  const ranked = ordersOnly
    ? [...list].sort((a, b) => b.orders - a.orders)
    : list.filter((r) => r.listings >= 1000 && r.vsAverage > 0).sort((a, b) => b.vsAverage - a.vsAverage);
  const takeaway = ranked.length === 0 ? null
    : ordersOnly
      ? `${ranked[0].key} brings ${outOfTen(ranked[0].orderShare)} of our sales.`
      : ranked.length === 1
        ? `${subject(ranked[0].key)} sell ${speedWords(ranked[0].vsAverage)}.`
        : `${subject(ranked[0].key)} sell ${speedWords(ranked[0].vsAverage)}. ${subject(ranked[ranked.length - 1].key)} sell ${speedWords(ranked[ranked.length - 1].vsAverage)}.`;
  const th = 'px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-500 whitespace-nowrap';
  return (
    <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {takeaway && <p className="text-base font-semibold text-slate-900 mt-1.5">{takeaway}</p>}
          <p className="text-xs text-slate-500 mt-1 max-w-3xl">{note}</p>
        </div>
        <ul className="flex items-center gap-4 text-xs text-slate-600">
          {!ordersOnly && <li className="flex items-center gap-1.5"><span aria-hidden className="w-3 h-2 rounded-sm" style={{ background: LISTED }} /> Share of what we list</li>}
          <li className="flex items-center gap-1.5"><span aria-hidden className="w-3 h-2 rounded-sm" style={{ background: SOLD }} /> Share of what we sell</li>
        </ul>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <caption className="sr-only">{title}</caption>
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr className="text-left">
              <th scope="col" className={th}>{groupLabel}</th>
              <th scope="col" className={`${th} w-64`}>{ordersOnly ? 'Share of our sales' : 'Listed compared with sold'}</th>
              {!ordersOnly && <th scope="col" className={th}>How fast it sells</th>}
              {showEvents && <th scope="col" className={`${th} text-right`}>Events earning</th>}
              {!ordersOnly && <th scope="col" className={`${th} text-right`}>Listed</th>}
              <th scope="col" className={`${th} text-right`}>Sales</th>
              <th scope="col" className={`${th} text-right`}>Failed sales</th>
              <th scope="col" className={`${th} text-right`}>Money made</th>
              <th scope="col" className={`${th} text-right`}>Typical sale</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.map((r) => {
              const failRate = r.orders + r.failed > 0 ? (r.failed / (r.orders + r.failed)) * 100 : 0;
              return (
                <tr key={r.key} className="hover:bg-slate-50/60">
                  <th scope="row" className="px-4 py-3 text-left font-semibold text-slate-800 whitespace-nowrap">
                    {linkFor ? <Link href={linkFor(r.key)} className="hover:text-purple-700">{r.key}</Link> : r.key}
                  </th>
                  <td className="px-4 py-3">
                    <div className="space-y-1" role="img"
                      aria-label={`${ordersOnly ? '' : `${r.listingShare.toFixed(0)}% of listings, `}${r.orderShare.toFixed(0)}% of orders`}>
                      {!ordersOnly && <Bar pct={r.listingShare} top={top} color={LISTED} />}
                      <Bar pct={r.orderShare} top={top} color={SOLD} />
                    </div>
                  </td>
                  {!ordersOnly && (
                    <td className="px-4 py-3">
                      <span className={`inline-flex text-xs font-semibold px-2 py-1 rounded-full whitespace-nowrap ${
                        r.vsAverage >= 1.5 ? 'bg-green-100 text-green-800' : r.vsAverage > 0.75 ? 'bg-slate-100 text-slate-600' : r.vsAverage > 0 ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-400'
                      }`}>
                        {r.listings > 0 ? speedWords(r.vsAverage) : 'nothing listed'}
                      </span>
                    </td>
                  )}
                  {showEvents && <td className="px-4 py-3 text-right tabular-nums text-slate-700 whitespace-nowrap">{num(r.selling ?? 0)} <span className="text-slate-400">of {num(r.events ?? 0)}</span></td>}
                  {!ordersOnly && <td className="px-4 py-3 text-right tabular-nums text-slate-700">{num(r.listings)}</td>}
                  <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-800">{num(r.orders)}</td>
                  <td className={`px-4 py-3 text-right tabular-nums ${failRate >= 8 ? 'text-red-600 font-semibold' : 'text-slate-600'}`}>
                    {r.failed > 0 ? `${r.failed} (${failRate.toFixed(1)}%)` : '0'}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-800">{money(r.revenue)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-600">{r.orders > 0 ? money(r.revenue / r.orders) : '—'}</td>
                </tr>
              );
            })}
            {list.length === 0 && (
              <tr><td colSpan={9} className="px-4 py-10 text-center text-sm text-slate-500">No sales in the last {periodLabel(days)}.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Bar({ pct, top, color }: { pct: number; top: number; color: string }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-2 rounded-r bg-slate-100 overflow-hidden">
        <div className="h-full rounded-r" style={{ width: `${(pct / top) * 100}%`, background: color }} />
      </div>
      <span className="w-10 text-right text-xs tabular-nums text-slate-700">{pct.toFixed(0)}%</span>
    </div>
  );
}

/** Orders per week, oldest to newest. */
function Spark({ values }: { values: number[] }) {
  const total = values.reduce((a, b) => a + b, 0);
  if (total === 0) return <span className="text-xs text-slate-300">no orders</span>;
  const max = Math.max(...values);
  return (
    <svg width={values.length * 9} height={24} role="img" aria-label={`${total} orders in the last ${values.length} weeks; ${values[values.length - 1]} this week`}>
      {values.map((v, i) => {
        const h = v === 0 ? 2 : Math.max(4, (v / max) * 22);
        return <rect key={i} x={i * 9} y={24 - h} width={7} height={h} rx={1.5} fill={v === 0 ? '#e2e8f0' : '#9333ea'}><title>{`${v} order${v === 1 ? '' : 's'}, ${values.length - 1 - i === 0 ? 'this week' : `${values.length - 1 - i} week${values.length - 1 - i === 1 ? '' : 's'} ago`}`}</title></rect>;
      })}
    </svg>
  );
}

/* ─────────────────────────── small pieces ───────────────────────────────── */

/**
 * Orders come from Automatiq through the Orders page, which is the only thing
 * that syncs them. If nobody has had it open, the scorecard is behind, and the
 * reader should know by how much.
 */
function SyncNote({ at }: { at: number | null }) {
  const hours = at ? (Date.now() - at) / 3_600_000 : Infinity;
  const stale = hours >= 2;
  const when = !at ? 'never' : hours < 1 ? `${Math.max(1, Math.round(hours * 60))} minutes ago` : hours < 48 ? `${Math.round(hours)} hours ago` : `${Math.round(hours / 24)} days ago`;
  return (
    <p className={`text-xs rounded-lg px-3 py-2 border ${stale ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-slate-50 border-slate-200 text-slate-600'}`}>
      Orders last synced from Automatiq {when}.{' '}
      {stale && <>Newer orders are not counted yet. </>}
      <Link href="/dashboard/orders" className="font-semibold underline underline-offset-2">Open the Orders page to sync now</Link>
      {' '}(the scorecard then catches up within 5 minutes).
    </p>
  );
}

/**
 * A headline number with its change against the previous period of the same
 * length. Green means better, red worse; for failure rates lower is better.
 */
function KpiCard({ label, value, kpi, days, format, lowerIsBetter, hint }: {
  label: string; value: string; kpi: Kpi; days: number; format: (n: number) => string; lowerIsBetter?: boolean; hint?: string;
}) {
  const change = kpi.change;
  const flat = change == null || Math.abs(change) < 1;
  const good = !flat && (lowerIsBetter ? change! < 0 : change! > 0);
  const Icon = flat ? Minus : change! > 0 ? ArrowUp : ArrowDown;
  return (
    <div className="bg-white p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{value}</p>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-xs">
        <span className={`inline-flex items-center gap-0.5 font-semibold rounded px-1 py-0.5 ${
          flat ? 'bg-slate-100 text-slate-600' : good ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'
        }`}>
          <Icon className="w-3 h-3" aria-hidden />
          {change == null ? 'new' : `${Math.abs(change) < 1 ? '0' : Math.abs(Math.round(change))}%`}
          <span className="sr-only">{flat ? ' no change' : good ? ' better' : ' worse'}</span>
        </span>
        <span className="text-slate-500">vs {format(kpi.previous)} the {periodLabel(days)} before</span>
      </p>
      {hint && <p className="text-[11px] text-slate-400 mt-1">{hint}</p>}
    </div>
  );
}

function Count({ n }: { n: number }) {
  return <span className="ml-1 text-[11px] font-normal opacity-70 tabular-nums">{num(n)}</span>;
}

function Seg({ href, active, title, children }: { href: string; active: boolean; title?: string; children: React.ReactNode }) {
  return (
    <Link href={href} title={title} aria-current={active ? 'page' : undefined}
      className={`px-3 py-2 text-sm whitespace-nowrap transition-colors ${active ? 'bg-slate-900 text-white font-semibold' : 'text-slate-600 hover:bg-slate-50'}`}>
      {children}
    </Link>
  );
}

function Chip({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-current={active ? 'page' : undefined}
      className={`px-2.5 py-1 text-xs rounded-full border whitespace-nowrap transition-colors ${
        active ? 'bg-purple-600 border-purple-600 text-white font-semibold' : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
      }`}>
      {children}
    </Link>
  );
}

function PageLink({ href, disabled, children }: { href: string; disabled: boolean; children: React.ReactNode }) {
  const cls = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white';
  return disabled
    ? <span className={`${cls} opacity-40`} aria-disabled="true">{children}</span>
    : <Link href={href} className={`${cls} hover:bg-slate-50`}>{children}</Link>;
}
