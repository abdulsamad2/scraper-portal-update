import Link from 'next/link';
import { loadNlaOrders, linkingSince } from '@/lib/nlaData';
import { lastChange } from '@/lib/inventoryOutcomes';
import { Patterns, num } from './orders/parts';

/**
 * The Scorecard's "Orders and the listings behind them" overview: how many orders are linked to the listing they
 * sold from, what that listing had last done before the sale, and which kind ends as NLA. Every order is on the
 * details page.
 */
export default async function OrdersListings({ from, to, market, periodKey }: { from: number; to: number; market?: string; periodKey: string }) {
  const [orders, since] = await Promise.all([loadNlaOrders({ from, to, market }), linkingSince()]);
  const linked = orders.filter((o) => lastChange(o));
  const nla = orders.filter((o) => o.status === 'rejected');
  const q = new URLSearchParams({ period: periodKey, ...(market ? { market } : {}) });
  const details = (extra: Record<string, string> = {}) => `/dashboard/scorecard/orders?${new URLSearchParams({ ...Object.fromEntries(q), ...extra })}`;

  // Nothing is linked yet: one line says so, without a panel of zeros
  if (linked.length === 0) {
    return (
      <p className="rounded-2xl bg-white ring-1 ring-slate-200 px-4 sm:px-5 py-3 text-sm text-slate-600">
        No order in this period is linked to the listing it sold from yet{since ? '' : ': linking starts with the first order that arrives after listing recording is switched on'}.{' '}
        {nla.length > 0 && <><span className="font-medium text-rose-700">{num(nla.length)} could not be filled</span>. </>}
        <Link href={details()} className="font-medium text-indigo-700 hover:underline">See every order</Link>
      </p>
    );
  }

  return (
    <section aria-label="Orders and the listings behind them" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-100">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">What the linked orders show</h3>
          <p className="text-xs text-slate-500">
            {num(linked.length)} orders in this period are linked to the listing they sold from
          </p>
        </div>
        <div className="flex items-center gap-2">
          {nla.length > 0 && <Link href={details({ result: 'nla' })} className="px-3 py-1.5 rounded-lg text-sm font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">See NLA orders</Link>}
          <Link href={details()} className="px-3 py-1.5 rounded-lg text-sm font-medium bg-slate-900 text-white hover:bg-slate-700">See every order</Link>
        </div>
      </div>

      <div className="p-4 sm:p-5"><Patterns orders={orders} since={since} compact /></div>

    </section>
  );
}
