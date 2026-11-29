import type { ReactNode } from 'react';
import { CHANGES, TYPE_ORDER, lastChange, changeLine, changeGroups, countBy, ticketType, type Group, type InvOrder } from '@/lib/inventoryOutcomes';
import { minutesText } from '@/lib/orderOriginRules';

/** Shared pieces of "Orders and the listings behind them": the Scorecard section and its details page. */

export const num = (n: number) => n.toLocaleString('en-US');
export const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
export const pct = (a: number, b: number, digits = 1) => (b ? `${((a / b) * 100).toFixed(digits)}%` : '—');

const TONE = {
  sky: 'bg-sky-50 text-sky-800 ring-sky-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  violet: 'bg-violet-50 text-violet-800 ring-violet-200', slate: 'bg-slate-100 text-slate-700 ring-slate-200',
  teal: 'bg-emerald-50 text-emerald-800 ring-emerald-200', rose: 'bg-rose-50 text-rose-700 ring-rose-200',
};
const DOT = { sky: 'bg-sky-500', amber: 'bg-amber-500', violet: 'bg-violet-500', slate: 'bg-slate-400', teal: 'bg-emerald-500', rose: 'bg-rose-500' };

export function Chip({ tone, children }: { tone: keyof typeof TONE; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap ${TONE[tone]}`}>{children}</span>;
}

/** The last thing a listing did before it sold: a coloured label and one plain line. */
export function LastChange({ order }: { order: InvOrder }) {
  const key = lastChange(order);
  const c = CHANGES.find((x) => x.key === key);
  if (!c) return <span className="text-sm text-slate-400">Not linked to a listing</span>;
  return (
    <div className="min-w-0">
      <Chip tone={c.tone}>{c.label}</Chip>
      <p className="mt-1 text-sm text-slate-600">{changeLine(order)}</p>
    </div>
  );
}

/**
 * The two pattern tables side by side, with one line on what came in through the drop hold. Shared by the
 * Scorecard section and the details page so both always read the same.
 */
export function Patterns({ orders }: { orders: InvOrder[] }) {
  const rate = orders.length ? orders.filter((o) => o.status === 'rejected').length / orders.length : 0;
  const linked = orders.filter((o) => lastChange(o));
  const dropKeys = new Set(CHANGES.filter((c) => c.drop).map((c) => c.key as string));
  const groups = changeGroups(linked);
  const drops = groups.filter((g) => dropKeys.has(g.key));
  const fromDrops = drops.reduce((a, g) => a + g.orders, 0), dropNla = drops.reduce((a, g) => a + g.nla, 0);
  return (
    <div className="grid gap-x-10 gap-y-8 lg:grid-cols-5">
      <div className="lg:col-span-3">
        <PatternTable timing title="How the listing came to be on sale, and how soon it sold"
          hint="Came in through a held drop, had its price changed, or sat unchanged. Counted over orders linked to their listing."
          groups={groups} overallRate={rate} dots={Object.fromEntries(CHANGES.map((c) => [c.key, c.tone]))}
          empty="No orders are linked to a listing yet. Linking starts when an order arrives after the recorder is live." />
        {linked.length > 0 && (
          <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            <span className="font-semibold text-slate-900">{num(fromDrops)} of {num(linked.length)}</span> linked orders ({pct(fromDrops, linked.length, 0)}) came from inventory that joined the CSV through the drop hold; {num(dropNla)} of those ended as NLA ({pct(dropNla, fromDrops)}).
          </p>
        )}
      </div>
      <div className="lg:col-span-2">
        <PatternTable title="Ticket type of the listing" hint="Standard, resale, or a POS listing that did not come from our CSV."
          groups={countBy(orders, ticketType, TYPE_ORDER)} overallRate={rate} />
      </div>
    </div>
  );
}

/**
 * One question, one row per answer: how many orders it brought (the bar), how many ended as NLA and how often.
 * The NLA rate turns red at twice the overall rate, once there are at least 3 NLAs to go on.
 */
export function PatternTable({ title, hint, groups, overallRate, dots, empty, timing }: {
  title: string; hint?: string; groups: Group[]; overallRate: number; dots?: Record<string, keyof typeof DOT>; empty?: string;
  /** Also show the typical cut and how soon after the change (or joining the CSV) the order came */
  timing?: boolean;
}) {
  const total = groups.reduce((a, g) => a + g.orders, 0);
  const max = Math.max(1, ...groups.map((g) => g.orders));
  return (
    <div>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
      {groups.length === 0 ? <p className="mt-4 rounded-xl bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">{empty ?? 'No orders in this period.'}</p> : (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] font-medium text-slate-400">
              <th scope="col" className="pb-2 font-medium">Listing</th>
              <th scope="col" className="pb-2 font-medium">Orders</th>
              {timing && <th scope="col" className="pb-2 text-right font-medium" title="Middle value of the cuts in this group">Typical cut</th>}
              {timing && <th scope="col" className="pb-2 text-right font-medium" title="Middle value: half the orders came sooner. For a drop, counted from the moment it joined the CSV.">Order came after</th>}
              <th scope="col" className="pb-2 text-right font-medium">NLA</th>
              <th scope="col" className="pb-2 text-right font-medium">NLA rate</th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => {
              const rate = g.orders ? g.nla / g.orders : 0;
              const bad = g.nla >= 3 && overallRate > 0 && rate >= overallRate * 2;
              return (
                <tr key={g.key} className="border-t border-slate-100">
                  <th scope="row" className={`${timing ? 'w-[30%]' : 'w-[38%]'} py-2 pr-3 text-left font-medium text-slate-800`}>
                    <span className="flex items-center gap-2">
                      {dots && <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[dots[g.key] ?? 'slate']}`} aria-hidden />}
                      {g.label}
                    </span>
                  </th>
                  <td className="py-2 pr-3">
                    <div className="flex items-center gap-2.5">
                      <div className="h-1.5 flex-1 rounded-full bg-slate-100"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${(g.orders / max) * 100}%`, minWidth: 3 }} /></div>
                      <span className="w-24 shrink-0 text-right tabular-nums text-slate-700">{num(g.orders)} <span className="text-xs text-slate-400">{pct(g.orders, total, 0)}</span></span>
                    </div>
                  </td>
                  {timing && <td className="py-2 pl-2 text-right tabular-nums text-slate-600">{g.cut != null ? `${g.cut}%` : <span className="text-slate-300">—</span>}</td>}
                  {timing && <td className="py-2 pl-2 text-right tabular-nums text-slate-600 whitespace-nowrap">{g.soldAfter != null ? minutesText(g.soldAfter) : <span className="text-slate-300">—</span>}</td>}
                  <td className={`py-2 pl-2 text-right tabular-nums ${g.nla ? 'text-slate-700' : 'text-slate-300'}`}>{num(g.nla)}</td>
                  <td className={`py-2 pl-2 text-right tabular-nums ${bad ? 'font-semibold text-rose-600' : 'text-slate-500'}`}>{pct(g.nla, g.orders)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
