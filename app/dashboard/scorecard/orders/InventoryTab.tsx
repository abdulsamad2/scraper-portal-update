import Link from 'next/link';
import type { Period } from '@/lib/scorecard';
import { loadNlaOrders, marketLabel } from '@/lib/nlaData';
import { SETTLED, inventoryType, minutesText, nlaBreakdown, oneIn } from '@/lib/orderOriginRules';
import { Section, StatStrip, Explain, NlaBars, Tag, Choices, money, num, pct, focusRing } from './ui';
import OrderTimeline from '../../orders/OrderTimeline';
import type { OrdersParams } from './page';

/**
 * Which kinds of inventory bring orders and which end as NLA: drops, price cuts, undercuts and listings that sat
 * unchanged, read from the listing history each order records when it arrives.
 */

const ORDER: string[] = ['drop_new_seats', 'drop_price_cut', 'drop_returned', 'drop_undercut', 'price_cut', 'price_raise', 'changed', 'fresh', 'week', 'old', 'unknown'];
const TONE: Record<string, 'amber' | 'violet' | 'rose' | 'sky' | 'slate' | 'teal'> = {
  drop_new_seats: 'sky', drop_price_cut: 'amber', drop_returned: 'violet', drop_undercut: 'rose', price_cut: 'amber', price_raise: 'sky',
  changed: 'slate', fresh: 'teal', week: 'teal', old: 'teal', unknown: 'slate',
};

export default async function InventoryTab({ period, market, inv, outcome, href }: { period: Period; market: string; inv: string; outcome: string; href: (p: Partial<OrdersParams>) => string }) {
  const orders = await loadNlaOrders({ from: period.from, to: period.to, market: market || undefined });
  const tracked = orders.filter((o) => o.origin);
  const t = nlaBreakdown(orders);

  // Every tracked order counts towards "brings orders"; only finished ones towards the NLA rate
  const groups = new Map<string, { key: string; label: string; orders: number; revenue: number; settled: number; nla: number; minutes: number[] }>();
  for (const o of tracked) {
    const it = inventoryType(o.origin!);
    const g = groups.get(it.key) ?? groups.set(it.key, { key: it.key, label: it.label, orders: 0, revenue: 0, settled: 0, nla: 0, minutes: [] }).get(it.key)!;
    g.orders++; g.revenue += o.total || 0;
    if (SETTLED.has(String(o.status))) { g.settled++; if (o.status === 'rejected') g.nla++; }
    if (o.origin!.minutesListed != null) g.minutes.push(o.origin!.minutesListed);
  }
  const rows = [...groups.values()].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  const totalOrders = tracked.length;
  const settled = rows.reduce((a, g) => a + g.settled, 0), nla = rows.reduce((a, g) => a + g.nla, 0);
  const avg = settled ? nla / settled : 0;
  const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

  // Orders whose listing was not in the log stay out of the list unless asked for: they have no history to show
  const known = tracked.filter((o) => o.origin!.found);
  const list = tracked
    .filter((o) => (inv ? inventoryType(o.origin!).key === inv : o.origin!.found))
    .filter((o) => !outcome || (outcome === 'nla' ? o.status === 'rejected' : outcome === 'filled' ? SETTLED.has(String(o.status)) && o.status !== 'rejected' : !SETTLED.has(String(o.status))))
    .sort((a, b) => new Date(b.order_date!).getTime() - new Date(a.order_date!).getTime())
    .slice(0, 40);

  if (!known.length) {
    return (
      <div className="space-y-6">
        <Explain title="Collecting from the next deploy">
          Every new order records the listing it sold from: a held drop that joined the CSV, a price cut, an undercut, or a
          listing that sat unchanged, and when each change happened. There is no such record for older orders, so this page
          fills in as new orders arrive and finish. Expect the first rows within a day of the deploy, and a clear picture
          after a few weeks.
        </Explain>
        <Section title="What this will show" intro="One row per kind of inventory, for example:">
          <ul className="space-y-2 text-[15px] text-slate-600">
            <li><span className="font-medium text-slate-800">Drop: price cut</span>: how many orders came from price cuts that passed the hold, and how many of those ended as NLA.</li>
            <li><span className="font-medium text-slate-800">Drop: far under section</span>: the same for undercuts.</li>
            <li><span className="font-medium text-slate-800">Price cut (not held)</span>: smaller cuts that went straight on sale.</li>
            <li><span className="font-medium text-slate-800">Unchanged 1–7 days</span>: steady listings, the usual baseline.</li>
          </ul>
        </Section>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <StatStrip items={[
        { label: 'Orders with a listing history', value: num(known.length), note: `${pct(known.length, orders.length)} of orders in ${period.label.toLowerCase()}${totalOrders > known.length ? `; ${num(totalOrders - known.length)} sold from a listing not in the log` : ''}` },
        { label: 'Finished among them', value: num(settled) },
        { label: 'Not filled (NLA)', value: num(nla), tone: nla ? 'rose' : 'teal', note: oneIn(avg) ? `About ${oneIn(avg)}` : 'None' },
        { label: 'From held drops', value: num(rows.filter((g) => g.key.startsWith('drop_')).reduce((a, g) => a + g.orders, 0)), note: 'Drops, cuts and undercuts that passed the hold' },
      ]} />

      <Section title="Which inventory brings orders, and which ends as NLA" flush
        intro="Each order counted once, by the listing it sold from. Share of orders includes orders still in progress; the NLA rate counts finished orders only. Red means at least twice the average NLA rate.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[46rem] text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-400">
                <th scope="col" className="px-5 py-3 font-normal">Inventory the order sold from</th>
                <th scope="col" className="py-3 pr-4 font-normal w-[26%]">Share of orders</th>
                <th scope="col" className="py-3 pr-4 text-right font-normal">Revenue</th>
                <th scope="col" className="py-3 pr-4 text-right font-normal">NLA</th>
                <th scope="col" className="py-3 pr-4 text-right font-normal">NLA rate</th>
                <th scope="col" className="py-3 pr-5 text-right font-normal" title="Middle value: half sold sooner after the listing last changed">Sold after the change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => {
                const rate = g.settled ? g.nla / g.settled : 0;
                const hot = g.nla > 0 && rate >= avg * 2;
                return (
                  <tr key={g.key} className={`border-t border-slate-100 ${inv === g.key ? 'bg-violet-50/50' : ''}`}>
                    <th scope="row" className="px-5 py-3 text-left font-normal">
                      <Link href={href({ inv: inv === g.key ? '' : g.key })} className={`hover:underline ${focusRing}`}><Tag tone={TONE[g.key] ?? 'slate'}>{g.label}</Tag></Link>
                    </th>
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 rounded-full bg-slate-100"><div className="h-full rounded-full bg-slate-400" style={{ width: `${(g.orders / totalOrders) * 100}%`, minWidth: 3 }} /></div>
                        <span className="w-24 text-right text-xs tabular-nums text-slate-500">{pct(g.orders, totalOrders)}, {num(g.orders)}</span>
                      </div>
                    </td>
                    <td className="py-3 pr-4 text-right tabular-nums text-slate-700">{money(g.revenue)}</td>
                    <td className={`py-3 pr-4 text-right tabular-nums ${g.nla ? 'font-semibold text-rose-600' : 'text-slate-400'}`}>{g.nla}</td>
                    <td className={`py-3 pr-4 text-right tabular-nums ${hot ? 'font-semibold text-rose-600' : 'text-slate-600'}`}>{g.settled ? pct(g.nla, g.settled) : '—'}</td>
                    <td className="py-3 pr-5 text-right tabular-nums text-slate-600">{minutesText(median(g.minutes))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-10 xl:grid-cols-2">
        <Section title="Was it still in our listings when it sold?" intro="A listing sold after we pulled it means a marketplace was slow to take it down.">
          <NlaBars rows={t.byPulled} average={avg} />
        </Section>
        <Section title="How deep the price cut was" intro="Price cuts and held cuts or undercuts, by size.">
          <NlaBars rows={t.byCut} average={avg} />
        </Section>
        <Section title="Other seats left in the section" intro="With no other seats to offer, a buyer whose seats are gone cannot be moved.">
          <NlaBars rows={t.byDepth} average={avg} />
        </Section>
        <Section title="Ticket type">
          <NlaBars rows={t.byType} average={avg} />
        </Section>
      </div>

      <Section title="The orders behind it" flush
        intro={`Newest first, up to 40${inv ? `, from "${rows.find((g) => g.key === inv)?.label ?? inv}" listings` : ''}. Pick a kind above or a result here.`}>
        <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-slate-100 px-5 py-4">
          <Choices label="Kind" value={inv} href={(v: string) => href({ inv: v })} options={[['', 'All'], ...rows.map((g) => [g.key, g.label] as [string, string])]} />
          <Choices label="Result" value={outcome} href={(v: string) => href({ outcome: v })} options={[['', 'Any'], ['nla', 'Not filled'], ['filled', 'Filled'], ['open', 'In progress']]} />
        </div>
        {list.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-400">No orders match.</p> : (
          <ul className="divide-y divide-slate-100">
            {list.map((o) => (
              <li key={o.order_id} className={`grid gap-4 px-5 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto] ${o.status === 'rejected' ? 'bg-rose-50/40' : ''}`}>
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">{o.event_name || 'Event'}</p>
                  <p className="text-sm text-slate-500">Section {o.section}, row {o.row}; {o.quantity} tickets, {money(o.total || 0)}; {marketLabel(o.marketplace || '')}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Tag tone={TONE[inventoryType(o.origin!).key] ?? 'slate'}>{inventoryType(o.origin!).label}</Tag>
                    <Tag tone={o.status === 'rejected' ? 'rose' : SETTLED.has(String(o.status)) ? 'teal' : 'sky'}>{o.status === 'rejected' ? 'Not filled (NLA)' : SETTLED.has(String(o.status)) ? 'Filled' : 'In progress'}</Tag>
                  </div>
                </div>
                <OrderTimeline order={o} compact />
                <Link href={`/dashboard/orders/${encodeURIComponent(o.order_id)}`} className={`self-start whitespace-nowrap text-sm font-medium text-violet-700 hover:underline ${focusRing}`}>Full history</Link>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
