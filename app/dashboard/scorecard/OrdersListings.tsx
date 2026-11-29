import Link from 'next/link';
import { loadNlaOrders, linkingSince } from '@/lib/nlaData';
import { lastChange } from '@/lib/inventoryOutcomes';
import { Patterns, money, num, pct } from './orders/parts';

/**
 * The Scorecard's "Orders and the listings behind them" overview: how many orders are linked to the listing they
 * sold from, what that listing had last done before the sale, and which kind ends as NLA. Every order is on the
 * details page.
 */
export default async function OrdersListings({ from, to, market, periodKey }: { from: number; to: number; market?: string; periodKey: string }) {
  const [orders, since] = await Promise.all([loadNlaOrders({ from, to, market }), linkingSince()]);
  const linked = orders.filter((o) => lastChange(o));
  const nla = orders.filter((o) => o.status === 'rejected');
  const lost = nla.reduce((a, o) => a + (Number(o.total) || 0), 0);
  const q = new URLSearchParams({ period: periodKey, ...(market ? { market } : {}) });
  const details = (extra: Record<string, string> = {}) => `/dashboard/scorecard/orders?${new URLSearchParams({ ...Object.fromEntries(q), ...extra })}`;

  const stats: Array<{ label: string; value: string; note: string; red?: boolean }> = [
    { label: 'Orders', value: num(orders.length), note: 'in this period' },
    { label: 'Linked to their listing', value: num(linked.length), note: `${pct(linked.length, orders.length, 0)} of orders` },
    { label: 'NLA orders', value: num(nla.length), note: `${money(lost)} of sales lost`, red: nla.length > 0 },
    { label: 'NLA rate', value: pct(nla.length, orders.length, 2), note: 'of all orders' },
  ];

  return (
    <section aria-label="Orders and the listings behind them" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-stretch gap-y-3 border-b border-slate-100">
        <dl className="grid flex-1 grid-cols-2 sm:grid-cols-4 divide-x divide-slate-100">
          {stats.map((s) => (
            <div key={s.label} className="px-4 sm:px-5 py-4">
              <dt className="text-xs text-slate-500">{s.label}</dt>
              <dd className={`mt-1 text-2xl font-semibold tracking-tight tabular-nums ${s.red ? 'text-rose-600' : 'text-slate-900'}`}>{s.value}</dd>
              <dd className="mt-0.5 text-xs text-slate-500">{s.note}</dd>
            </div>
          ))}
        </dl>
        <div className="flex items-center gap-2 px-4 sm:px-5 py-3">
          {nla.length > 0 && <Link href={details({ result: 'nla' })} className="px-3 py-1.5 rounded-lg text-sm font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">NLA orders</Link>}
          <Link href={details()} className="px-3 py-1.5 rounded-lg text-sm font-medium bg-slate-900 text-white hover:bg-slate-700">Every order</Link>
        </div>
      </div>

      <div className="p-4 sm:p-5"><Patterns orders={orders} since={since} compact /></div>
      <p className="border-t border-slate-100 px-4 sm:px-5 py-2.5 text-xs text-slate-500">
        The full breakdown, by how each listing came to be on sale and by ticket type, with every order, is one click away: <Link href={details()} className="font-medium text-indigo-700 hover:underline">open every order</Link>.
      </p>

    </section>
  );
}
