import Link from 'next/link';
import dbConnect from '@/lib/dbConnect';
import { DropJoin } from '@/models/dropJoinModel';
import { DropSettings } from '@/models/dropSettingsModel';
import { loadNlaOrders } from '@/lib/nlaData';
import { changeGroups, cutDepth, lastChange, type ChangeKey } from '@/lib/inventoryOutcomes';
import { minutesText } from '@/lib/orderOriginRules';
import { keepFactor } from '@/lib/cutKeep';

/**
 * What held drops earned over the last 7 days, by kind: how many were held, how many were still there when the
 * hold ended and went on sale, and the orders, sales and NLAs that came from them. Orders are tied to a drop by
 * the listing they sold from (lib/orderOrigin), so this fills in from the day listings began to be recorded.
 */

const DAYS = 7;
const KINDS: Array<{ reason: string; key: ChangeKey; label: string }> = [
  { reason: 'new_seats', key: 'drop_new', label: 'New seats' },
  { reason: 'price_cut', key: 'drop_cut', label: 'Price cut' },
  { reason: 'undercut', key: 'drop_undercut', label: 'Undercut its section' },
  { reason: 'returned', key: 'drop_back', label: 'Seats came back' },
];
const num = (n: number) => n.toLocaleString('en-US');
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');

export default async function JoinedDrops() {
  const from = Date.now() - DAYS * 86_400_000;
  await dbConnect();
  const [held, orders, settings] = await Promise.all([
    DropJoin.aggregate([
      { $match: { heldAt: { $gte: new Date(from) } } },
      { $group: { _id: '$reason', held: { $sum: 1 }, joined: { $sum: { $cond: [{ $ne: ['$joinedAt', null] }, 1, 0] } } } },
    ]) as Promise<Array<{ _id: string; held: number; joined: number }>>,
    loadNlaOrders({ from, to: Infinity }),
    DropSettings.findOne({ key: 'singleton' }, { cutKeepPct: 1 }).lean() as unknown as Promise<{ cutKeepPct?: number } | null>,
  ]);
  const linked = orders.filter((o) => lastChange(o));
  const groups = new Map(changeGroups(linked).map((g) => [g.key, g]));
  const rows = KINDS.map((k) => ({ ...k, ...(held.find((h) => h._id === k.reason) ?? { held: 0, joined: 0 }), g: groups.get(k.key) })).filter((r) => r.held > 0 || r.g);
  const dropOrders = rows.reduce((a, r) => a + (r.g?.orders ?? 0), 0);
  const dropSales = rows.reduce((a, r) => a + (r.g?.revenue ?? 0), 0);
  const keep = settings?.cutKeepPct ?? 0;
  // What the cut and undercut sales would have brought with a quarter of each cut kept, shown while the lift is off
  const cutOrders = linked.filter((o) => (lastChange(o) === 'drop_cut' || lastChange(o) === 'drop_undercut') && o.status !== 'rejected' && cutDepth(o));
  const cutSales = cutOrders.reduce((a, o) => a + (Number(o.total) || 0), 0);
  const extra = cutOrders.reduce((a, o) => a + (Number(o.total) || 0) * (keepFactor(cutDepth(o), 25) - 1), 0);

  return (
    <section aria-label="What drops earned" className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2 p-5 border-b border-slate-100">
        <div>
          <h2 className="font-semibold text-slate-800">What drops earned, last {DAYS} days</h2>
          <p className="text-xs text-slate-500 mt-0.5">Held drops by kind: how many went on sale after the hold, and the orders that came from them.</p>
        </div>
        <p className="text-sm text-slate-700">
          <span className="text-2xl font-semibold text-slate-900 tabular-nums">{num(dropOrders)}</span> orders, {money(dropSales)} in sales
          {linked.length > 0 && <span className="text-slate-500"> ({pct(dropOrders, linked.length)} of orders linked to a listing)</span>}
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-slate-500">No drops were held in the last {DAYS} days.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr>
                <th scope="col" className="px-5 py-2.5 font-medium">Kind of drop</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Held</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium" title="Still on Ticketmaster when the hold ended, so it joined the CSV">Went on sale</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Orders</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">Sales</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium" title="Middle value of the cuts on the orders">Typical cut</th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium" title="Middle value, counted from the moment the drop joined the CSV">Order came after</th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">NLA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.reason}>
                  <th scope="row" className="px-5 py-2.5 text-left font-medium text-slate-800">{r.label}</th>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{num(r.held)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{num(r.joined)} <span className="text-xs text-slate-400">{pct(r.joined, r.held)}</span></td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-900">{num(r.g?.orders ?? 0)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-700">{money(r.g?.revenue ?? 0)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600">{r.g?.cut != null ? `${r.g.cut}%` : '—'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-slate-600 whitespace-nowrap">{r.g?.soldAfter != null ? minutesText(r.g.soldAfter) : '—'}</td>
                  <td className={`px-5 py-2.5 text-right tabular-nums ${r.g?.nla ? 'font-semibold text-rose-600' : 'text-slate-300'}`}>{num(r.g?.nla ?? 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {cutOrders.length > 0 && (
        <p className="border-t border-slate-100 bg-slate-50 px-5 py-3 text-sm text-slate-700">
          {keep > 0 ? (
            <>Keeping <span className="font-semibold">{keep}%</span> of each cut is on. Price-cut and undercut drops brought {num(cutOrders.length)} orders worth {money(cutSales)}.</>
          ) : (
            <>Price-cut and undercut drops brought {num(cutOrders.length)} orders worth {money(cutSales)}. With 25% of each cut kept as margin, the same orders would have brought about <span className="font-semibold text-emerald-700">{money(extra)} more</span>. Turn it on under Price cuts above.</>
          )}
        </p>
      )}
      <p className="border-t border-slate-100 px-5 py-2.5 text-xs text-slate-500">
        Every order and the listing it sold from is in the <Link href="/dashboard/scorecard/orders?change=drops" className="font-medium text-purple-700 hover:underline">Scorecard</Link>.
      </p>
    </section>
  );
}
