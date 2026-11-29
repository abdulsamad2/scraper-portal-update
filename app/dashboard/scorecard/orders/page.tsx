import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { periodOf, monthKey, eastern } from '@/lib/scorecard';
import { loadNlaOrders, marketLabel, type NlaOrder } from '@/lib/nlaData';
import { CHANGES, TYPE_ORDER, lastChange, ticketType, inCsv, inPortal, inSync } from '@/lib/inventoryOutcomes';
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

  const orders = await loadNlaOrders({ from: period.from, to: period.to, market: market || undefined });
  const nlaCount = orders.filter((o) => o.status === 'rejected').length;
  const linked = orders.filter((o) => lastChange(o));
  const dropKeys = new Set<string>(CHANGES.filter((c) => c.drop).map((c) => c.key));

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
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Orders and the listings behind them</h1>
          <p className="text-sm text-slate-500">
            {period.label}{market && `, ${marketLabel(market)}`}: {num(orders.length)} orders, {num(linked.length)} linked to their listing, <span className={nlaCount ? 'font-medium text-rose-600' : ''}>{num(nlaCount)} NLA</span> ({pct(nlaCount, orders.length, 2)}).
          </p>
        </div>
        <nav aria-label="Period" className="inline-flex gap-0.5 rounded-xl bg-slate-100/80 p-0.5 overflow-x-auto max-w-full">
          {periods.map(([k, l]) => <Link key={k} href={href({ period: k, page: undefined })} aria-current={period.key === k ? 'page' : undefined} className={pill(period.key === k)}>{l}</Link>)}
        </nav>
      </header>

      <section aria-label="Patterns" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm p-4 sm:p-5">
        <Patterns orders={orders} />
      </section>

      <section aria-label="Orders" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-slate-100 px-4 sm:px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{num(shown.length)} {shown.length === 1 ? 'order' : 'orders'}</h2>
          <nav aria-label="Result" className="inline-flex gap-0.5 rounded-xl bg-slate-100/80 p-0.5">
            {([['', 'All'], ['nla', 'NLA'], ['filled', 'Filled']] as const).map(([k, l]) => <Link key={k} href={href({ result: k || undefined, page: undefined })} aria-current={(sp.result ?? '') === k ? 'page' : undefined} className={pill((sp.result ?? '') === k)}>{l}</Link>)}
          </nav>
          <Filter label="Last change" value={sp.change ?? ''} options={[['', 'Any'], ['drops', 'Any drop'], ...CHANGES.map((c) => [c.key, c.label] as [string, string]), ['none', 'Not linked']]} href={(v) => href({ change: v || undefined, page: undefined })} />
          <Filter label="Ticket type" value={sp.type ?? ''} options={[['', 'Any'], ...TYPE_ORDER.map((t) => [t, t] as [string, string])]} href={(v) => href({ type: v || undefined, page: undefined })} />
        </div>

        {rows.length === 0 ? <p className="px-5 py-12 text-center text-sm text-slate-500">No orders match. Clear a filter or pick a longer period.</p> : (
          <ul className="divide-y divide-slate-100">
            {rows.map((o) => <OrderRow key={o.order_id} o={o} />)}
          </ul>
        )}

        {pages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-100 px-4 sm:px-5 py-3 text-sm">
            <span className="text-slate-500">Page {page} of {pages}</span>
            <span className="flex gap-2">
              {page > 1 && <Link href={href({ page: String(page - 1) })} className={`px-3 py-1.5 rounded-lg ring-1 ring-slate-200 text-slate-700 hover:bg-slate-50 ${focus}`}>Newer</Link>}
              {page < pages && <Link href={href({ page: String(page + 1) })} className={`px-3 py-1.5 rounded-lg ring-1 ring-slate-200 text-slate-700 hover:bg-slate-50 ${focus}`}>Older</Link>}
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
  const fact = (label: string, v: string) => (
    <span><span className="text-slate-500">{label}:</span> <span className={v.startsWith('Yes') ? 'text-emerald-700' : v === 'Not recorded' ? 'text-slate-400' : 'text-rose-700'}>{v}</span></span>
  );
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
      {nla && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-rose-100/70 px-4 sm:px-5 py-2 text-xs">
          <span className="font-medium text-rose-700">{nlaReasonText(o.reason)}</span>
          {fact('In our CSV', inCsv(o))}
          {fact('In our portal', inPortal(o))}
          {fact('In SeatScouts', inSync(o))}
        </div>
      )}
    </li>
  );
}
