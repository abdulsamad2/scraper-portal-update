import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { periodOf, monthKey, eastern } from '@/lib/scorecard';
import { loadNlaOrders, linkingSince, marketLabel, type NlaOrder } from '@/lib/nlaData';
import { CHANGES, TYPE_ORDER, NLA_CAUSE_WHAT, countBy, lastChange, ticketType, nlaCause } from '@/lib/inventoryOutcomes';
import { nlaReasonText } from '../../orders/OriginChip';
import { Chip, LastChange, Patterns, money, num, pct } from './parts';

/**
 * Orders and the listings behind them, in full: every order in the period next to the listing it sold from and
 * the last thing that listing did before the sale. The Scorecard shows the overview; this is the list.
 */

export const dynamic = 'force-dynamic';

type Params = { period?: string; market?: string; result?: string; change?: string; type?: string; page?: string };
const PER_PAGE = 50;
const focus = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';
const when = (d?: Date | string) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '—');

export default async function OrdersAndListingsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const sp = await searchParams;
  const now = Date.now();
  const { y, m } = eastern(now);
  const lastMonth = monthKey(new Date(Date.UTC(y, m - 1, 15)).getTime());
  const period = periodOf(sp.period || monthKey(now), now);
  const market = (sp.market ?? '').trim();
  const href = (patch: Partial<Params>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ period: period.key, market, result: sp.result, change: sp.change, type: sp.type, ...patch })) if (v) q.set(k, String(v));
    return `/dashboard/scorecard/orders?${q}`;
  };

  const [orders, since] = await Promise.all([loadNlaOrders({ from: period.from, to: period.to, market: market || undefined }), linkingSince()]);
  const nlaCount = orders.filter((o) => o.status === 'rejected').length;
  const linked = orders.filter((o) => lastChange(o));
  const dropKeys = new Set<string>(CHANGES.filter((c) => c.drop).map((c) => c.key));
  const nlaView = sp.result === 'nla';

  const shown = orders
    .filter((o) => (sp.result === 'nla' ? o.status === 'rejected' : sp.result === 'filled' ? o.status !== 'rejected' : true))
    .filter((o) => !sp.change || (sp.change === 'none' ? !lastChange(o) : sp.change === 'drops' ? dropKeys.has(lastChange(o) ?? '') : lastChange(o) === sp.change))
    .filter((o) => !sp.type || ticketType(o) === sp.type)
    .sort((a, b) => new Date(b.order_date!).getTime() - new Date(a.order_date!).getTime());
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const rows = shown.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  const periods: Array<[string, string]> = [[monthKey(now), 'This month'], [lastMonth, 'Last month'], ['3m', '3 months'], ['6m', '6 months']];
  const pill = (on: boolean) => `px-3 py-1.5 text-[13px] rounded-[10px] whitespace-nowrap ${focus} ${on ? 'bg-white text-slate-900 font-semibold shadow-sm ring-1 ring-slate-200/70' : 'text-slate-500 hover:text-slate-900'}`;

  return (
    <div className="w-full min-w-0 space-y-5">
      <header className="space-y-3">
        <Link href={`/dashboard/scorecard?period=${period.key}#orders`} className={`inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-900 rounded ${focus}`}>
          <ArrowLeft className="w-4 h-4" aria-hidden /> Scorecard
        </Link>
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">{nlaView ? 'NLA orders: what went wrong' : 'Orders and the listings behind them'}</h1>
          <p className="text-sm text-slate-500">
            {period.label}{market && `, ${marketLabel(market)}`}: {num(orders.length)} orders, {num(linked.length)} linked to their listing, <span className={nlaCount ? 'font-medium text-rose-600' : ''}>{num(nlaCount)} NLA</span> ({pct(nlaCount, orders.length, 2)}).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <nav aria-label="View" className="inline-flex gap-0.5 rounded-xl bg-slate-900 p-0.5">
            {([['', 'All orders'], ['nla', `NLA orders (${num(nlaCount)})`]] as const).map(([k, l]) => {
              const on = (nlaView ? 'nla' : '') === k;
              return <Link key={k} href={href({ result: k || undefined, change: undefined, type: undefined, page: undefined })} aria-current={on ? 'page' : undefined} className={`px-3.5 py-1.5 text-[13px] rounded-[10px] whitespace-nowrap ${focus} ${on ? 'bg-white text-slate-900 font-semibold' : 'text-slate-300 hover:text-white'}`}>{l}</Link>;
            })}
          </nav>
          <nav aria-label="Period" className="inline-flex gap-0.5 rounded-xl bg-slate-100/80 p-0.5 overflow-x-auto max-w-full">
            {periods.map(([k, l]) => <Link key={k} href={href({ period: k, page: undefined })} aria-current={period.key === k ? 'page' : undefined} className={pill(period.key === k)}>{l}</Link>)}
          </nav>
        </div>
      </header>

      {nlaView ? <NlaSummary all={orders.length} nla={orders.filter((o) => o.status === 'rejected')} since={since} /> : (
        <section aria-label="Patterns" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm p-4 sm:p-5">
          <Patterns orders={orders} since={since} />
        </section>
      )}

      <section id="orders-list" aria-label="Orders" className="scroll-mt-4 bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-slate-100 px-4 sm:px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{nlaView ? `Every NLA order (${num(shown.length)}), newest first` : `${num(shown.length)} ${shown.length === 1 ? 'order' : 'orders'}, newest first`}</h2>
          <Filter label="Last change" value={sp.change ?? ''} options={[['', 'Any'], ['drops', 'Any drop'], ...CHANGES.map((c) => [c.key, c.label] as [string, string]), ['none', 'Not linked']]} href={(v) => `${href({ change: v || undefined, page: undefined })}#orders-list`} />
          <Filter label="Ticket type" value={sp.type ?? ''} options={[['', 'Any'], ...TYPE_ORDER.map((t) => [t, t] as [string, string])]} href={(v) => `${href({ type: v || undefined, page: undefined })}#orders-list`} />
        </div>

        {rows.length === 0 ? <p className="px-5 py-12 text-center text-sm text-slate-500">No orders match. Clear a filter or pick a longer period.</p> : (
          <ul className="divide-y divide-slate-100">
            {rows.map((o) => <OrderRow key={o.order_id} o={o} />)}
          </ul>
        )}

        {pages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 sm:px-5 py-3 text-sm">
            <span className="text-slate-500">Showing <span className="font-medium text-slate-700">{num((page - 1) * PER_PAGE + 1)}</span>–<span className="font-medium text-slate-700">{num(Math.min(page * PER_PAGE, shown.length))}</span> of <span className="font-medium text-slate-700">{num(shown.length)}</span></span>
            <span className="flex items-center gap-2">
              {page > 1
                ? <Link href={`${href({ page: String(page - 1) })}#orders-list`} className={`px-3 py-1.5 rounded-lg ring-1 ring-slate-200 text-slate-700 hover:bg-slate-50 ${focus}`}>Previous</Link>
                : <span className="px-3 py-1.5 rounded-lg ring-1 ring-slate-100 text-slate-300">Previous</span>}
              <span className="text-slate-600">Page {num(page)} of {num(pages)}</span>
              {page < pages
                ? <Link href={`${href({ page: String(page + 1) })}#orders-list`} className={`px-3 py-1.5 rounded-lg ring-1 ring-slate-200 text-slate-700 hover:bg-slate-50 ${focus}`}>Next</Link>
                : <span className="px-3 py-1.5 rounded-lg ring-1 ring-slate-100 text-slate-300">Next</span>}
            </span>
          </div>
        )}
      </section>
    </div>
  );
}

/** A filter as plain links in a native disclosure: no client code, works with the keyboard. */
function Filter({ label, value, options, href }: { label: string; value: string; options: Array<[string, string]>; href: (v: string) => string }) {
  const current = options.find(([k]) => k === value)?.[1] ?? 'Any';
  return (
    <details className="relative">
      <summary className={`cursor-pointer list-none [&::-webkit-details-marker]:hidden rounded-lg px-3 py-1.5 text-[13px] ring-1 ${value ? 'bg-indigo-50 text-indigo-800 ring-indigo-200 font-medium' : 'text-slate-600 ring-slate-200 hover:text-slate-900'} ${focus}`}>
        {label}: {current}
      </summary>
      <ul className="absolute left-0 z-20 mt-1 min-w-[13rem] rounded-xl bg-white p-1 shadow-lg ring-1 ring-slate-200">
        {options.map(([k, l]) => (
          <li key={k}><Link href={href(k)} className={`block rounded-lg px-3 py-1.5 text-sm ${k === value ? 'bg-slate-100 font-medium text-slate-900' : 'text-slate-700 hover:bg-slate-50'} ${focus}`}>{l}</Link></li>
        ))}
      </ul>
    </details>
  );
}

/** One order: what was sold, the listing it sold from, that listing's last change, and what became of the order. */
function OrderRow({ o }: { o: NlaOrder }) {
  const nla = o.status === 'rejected';
  const id = o.origin?.inventoryId ?? (Number(o.custom_inventory_id) || null);
  const type = ticketType(o);
  const why = nla ? nlaCause(o) : null;
  return (
    <li className={nla ? 'bg-rose-50/40' : ''}>
      <div className="grid gap-x-6 gap-y-3 px-4 sm:px-5 py-3.5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] lg:items-start">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-900">{o.event_name || 'Event'}</p>
          <p className="mt-0.5 text-sm text-slate-600">Section {o.section}, row {o.row}, {o.quantity} × {o.unit_price ? money(o.unit_price) : '—'}</p>
          <p className="mt-0.5 text-xs text-slate-500">Sold {when(o.order_date)} on {marketLabel(o.marketplace || '')}</p>
        </div>

        <div className="min-w-0">
          <p className="text-[11px] font-medium text-slate-400">Listing it sold from</p>
          <p className="mt-0.5 text-sm text-slate-800">{type}</p>
          {id ? (
            <Link href={`/dashboard/drops/listing/${id}`} className={`text-xs text-indigo-700 hover:underline rounded ${focus}`}>Listing #{id}{o.origin?.price != null && `, listed at $${o.origin.price.toFixed(2)}`}</Link>
          ) : <p className="text-xs text-slate-400">No listing id on the order</p>}
        </div>

        <div className="min-w-0">
          <p className="text-[11px] font-medium text-slate-400">How it came to be on sale</p>
          <div className="mt-1"><LastChange order={o} /></div>
        </div>

        <div className="flex items-center gap-3 lg:flex-col lg:items-end lg:gap-1.5">
          <Chip tone={nla ? 'rose' : o.status === 'delivered' ? 'teal' : 'slate'}>{nla ? 'NLA' : o.status === 'delivered' ? 'Filled' : 'In progress'}</Chip>
          <Link href={`/dashboard/scorecard/orders/${encodeURIComponent(o.order_id)}`} className={`inline-flex items-center text-xs font-medium text-slate-500 hover:text-slate-900 rounded ${focus}`}>Full history<ChevronRight className="w-3.5 h-3.5" aria-hidden /></Link>
        </div>
      </div>
      {why && (
        <div className="border-t border-rose-100/70 px-4 sm:px-5 py-2.5 text-sm">
          <p className="text-slate-800"><span className="font-semibold text-rose-700">What went wrong: {why.cause}.</span> {why.text}</p>
          <p className="mt-0.5 text-xs text-slate-500">Reason SeatScouts gave: {nlaReasonText(o.reason)}</p>
        </div>
      )}
    </li>
  );
}

/**
 * The NLA view's own summary: how many orders could not be filled and what they cost, then what most likely went
 * wrong, counted from what was recorded on each order, with each cause said in a sentence.
 */
function NlaSummary({ all, nla, since }: { all: number; nla: NlaOrder[]; since: Date | null }) {
  const lost = nla.reduce((a, o) => a + (Number(o.total) || 0), 0);
  // Known causes first, most common on top; orders with no listing data go last so they do not bury the rest
  const causes = countBy(nla, (o) => nlaCause(o).cause).sort((a, b) => Number(a.key === 'No listing data') - Number(b.key === 'No listing data') || b.orders - a.orders);
  const reasons = countBy(nla, (o) => nlaReasonText(o.reason));
  const unknown = causes.find((c) => c.key === 'No listing data')?.orders ?? 0;
  const day = since ? new Date(since).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : null;
  const max = Math.max(1, ...causes.filter((c) => c.key !== 'No listing data').map((c) => c.orders));
  if (nla.length === 0) return <section aria-label="NLA summary" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm p-8 text-center text-sm text-slate-600">No order in this period ended as NLA.</section>;
  return (
    <section aria-label="NLA summary" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm overflow-hidden">
      <dl className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100">
        {[['Orders we could not fill', num(nla.length), 'NLA means no longer available'], ['Sales lost', money(lost), 'before any marketplace penalty'], ['Share of all orders', pct(nla.length, all, 2), `${num(nla.length)} of ${num(all)} orders`]].map(([l, v, n]) => (
          <div key={l} className="px-4 sm:px-5 py-4">
            <dt className="text-xs text-slate-500">{l}</dt>
            <dd className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">{v}</dd>
            <dd className="mt-0.5 text-xs text-slate-500">{n}</dd>
          </div>
        ))}
      </dl>

      {unknown > 0 && (
        <p className="border-b border-amber-200 bg-amber-50 px-4 sm:px-5 py-3 text-sm leading-relaxed text-amber-900">
          <span className="font-semibold">{num(unknown)} of these {num(nla.length)} orders have no listing data.</span>{' '}
          {day ? `Listing data starts on ${day}; orders before that cannot be traced back to their listing.` : 'Listing data is not being recorded yet.'} Their cause is shown as &ldquo;No listing data&rdquo;, with only the reason SeatScouts gave.
        </p>
      )}

      <div className="grid xl:grid-cols-3 xl:divide-x divide-slate-100">
        <div className="xl:col-span-2 px-4 sm:px-5 py-4">
          <h2 className="text-[15px] font-semibold text-slate-900">What most likely went wrong</h2>
          <p className="mt-0.5 text-xs text-slate-500">Worked out for each order from where its listing was when the order arrived.</p>
          <ul className="mt-3 space-y-4">
            {causes.map((c) => (
              <li key={c.key}>
                <div className="flex items-center gap-3">
                  <span className="w-64 shrink-0 text-sm font-medium text-slate-900">{c.label}</span>
                  <div className="h-2.5 flex-1 rounded-full bg-slate-100"><div className={`h-full rounded-full ${c.key === 'No listing data' ? 'bg-slate-300' : 'bg-rose-500'}`} style={{ width: `${Math.min(100, (c.orders / max) * 100)}%`, minWidth: 4 }} /></div>
                  <span className="w-28 shrink-0 text-right text-sm tabular-nums"><span className="font-semibold text-slate-900">{num(c.orders)}</span> <span className="text-slate-500">{c.orders === 1 ? 'order' : 'orders'}</span> <span className="text-xs text-slate-400">{pct(c.orders, nla.length, 0)}</span></span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{NLA_CAUSE_WHAT[c.key]}</p>
              </li>
            ))}
          </ul>
        </div>
        <div className="border-t border-slate-100 px-4 sm:px-5 py-4 xl:border-t-0">
          <h2 className="text-[15px] font-semibold text-slate-900">Reason SeatScouts gave</h2>
          <p className="mt-0.5 text-xs text-slate-500">The code on the rejected order. SeatScouts does not document these, so they are described as they read.</p>
          <ul className="mt-3 space-y-1.5 text-sm">
            {reasons.map((r) => (
              <li key={r.key} className="flex justify-between gap-4"><span className="min-w-0 text-slate-700">{r.label}</span><span className="shrink-0 tabular-nums text-slate-500">{num(r.orders)} <span className="text-xs text-slate-400">{pct(r.orders, nla.length, 0)}</span></span></li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
