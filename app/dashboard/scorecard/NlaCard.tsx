import Link from 'next/link';
import { loadNlaOrders, marketLabel } from '@/lib/nlaData';
import { nlaFacts, type NlaGroup } from '@/lib/orderOriginRules';

/** The Scorecard's NLA summary: the rate, money lost and the worst groups, linking to the full NLA page. */
export default async function NlaCard({ from, to, market, label, periodKey }: { from: number; to: number; market?: string; label: string; periodKey: string }) {
  const f = nlaFacts(await loadNlaOrders({ from, to, market }));
  const lost = f.byLead.reduce((a, g) => a + g.nlaRevenue, 0);
  const rate = (g: NlaGroup) => (g.orders ? g.nla / g.orders : 0);
  // The groups that fail most often, among those with enough orders to mean something
  const worst = [
    ...f.byLead.map((g) => ({ ...g, label: `${g.label} before the event` })),
    ...f.byQty,
    ...f.byMarket.map((g) => ({ ...g, label: marketLabel(g.key) })),
  ].filter((g) => g.orders >= 50 && g.nla > 0).sort((a, b) => rate(b) - rate(a)).slice(0, 3);
  const q = new URLSearchParams({ period: periodKey, ...(market ? { market } : {}) });

  return (
    <section aria-label="NLA" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm p-4 sm:p-5 flex flex-wrap items-center gap-x-8 gap-y-3">
      <div>
        <h2 className="text-sm font-semibold text-slate-900">Orders we could not fill (NLA)</h2>
        <p className="text-xs text-slate-500">{label}{market && ` · ${marketLabel(market)}`}</p>
      </div>
      <div className="flex gap-6 tabular-nums">
        <div><p className="text-[11px] text-slate-500">NLA</p><p className="text-lg font-semibold text-slate-900">{f.nla}</p></div>
        <div><p className="text-[11px] text-slate-500">Rate</p><p className={`text-lg font-semibold ${f.settled && f.nla / f.settled >= 0.015 ? 'text-rose-700' : 'text-slate-900'}`}>{f.settled ? `${((f.nla / f.settled) * 100).toFixed(2)}%` : '—'}</p></div>
        <div><p className="text-[11px] text-slate-500">Sales lost</p><p className="text-lg font-semibold text-slate-900">${Math.round(lost).toLocaleString('en-US')}</p></div>
      </div>
      {worst.length > 0 && (
        <ul className="text-xs text-slate-600 space-y-0.5">
          {worst.map((g) => <li key={g.label}>Worst: <span className="font-medium text-slate-800">{g.label}</span> · {(rate(g) * 100).toFixed(1)}% ({g.nla}/{g.orders})</li>)}
        </ul>
      )}
      <Link href={`/dashboard/scorecard/orders?${q}`} className="ml-auto px-3 py-1.5 rounded-lg text-sm font-medium bg-slate-900 text-white hover:bg-slate-700">Order analysis →</Link>
    </section>
  );
}
