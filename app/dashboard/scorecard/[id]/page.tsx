import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { loadScorecardData, loadEventSections } from '@/lib/scorecardData';
import { scoreEvents, isFailed, levelOf, byMarketplace, stockChange } from '@/lib/scorecard';
import { loadEventSnapshots } from '@/lib/inventorySnapshot';

/**
 * One event on the scorecard: what it carries section by section, next to what
 * each section actually sold. Sections with listings and no orders are the ones
 * priced out or simply not wanted.
 */
export const dynamic = 'force-dynamic';

const WEEKS = 12;
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');
const date = (v: string | Date | null | undefined, withTime = false) =>
  v ? new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}) }).format(new Date(v)) : '—';

export default async function ScorecardEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await loadScorecardData();
  const event = data.events.find((e) => String(e._id) === id);
  if (!event) notFound();

  const [row] = scoreEvents([event], data.listingsByMappingId, data.orders);
  const orders = data.orders
    .filter((o) => String(o.pos_event_id ?? '') === String(event.mapping_id))
    .sort((a, b) => new Date(b.order_date ?? 0).getTime() - new Date(a.order_date ?? 0).getTime());
  const good = orders.filter((o) => !isFailed(o.status));
  const [inventory, snapshots] = await Promise.all([
    loadEventSections(String(event.mapping_id)),
    loadEventSnapshots(String(event.mapping_id)).catch(() => []),
  ]);
  const stock = stockChange(snapshots[0], snapshots.at(-1));
  const mostSeats = Math.max(1, ...snapshots.map((x) => x.seats));

  // Every section that is listed or has sold, side by side.
  type Line = { section: string; listings: number; seats: number; avgPrice: number; minPrice: number; orders: number; seatsSold: number; revenue: number; failed: number; last: number };
  const lines = new Map<string, Line>();
  const line = (section: string) => lines.get(section) ?? lines.set(section, { section, listings: 0, seats: 0, avgPrice: 0, minPrice: 0, orders: 0, seatsSold: 0, revenue: 0, failed: 0, last: 0 }).get(section)!;
  for (const s of inventory) Object.assign(line(s.section), s);
  for (const o of orders) {
    const l = line(String(o.section ?? '').trim() || '—');
    if (isFailed(o.status)) { l.failed++; continue; }
    l.orders++;
    l.seatsSold += o.quantity ?? 0;
    l.revenue += o.total ?? 0;
    l.last = Math.max(l.last, new Date(o.order_date ?? 0).getTime());
  }
  const sections = [...lines.values()].sort((a, b) => b.orders - a.orders || b.revenue - a.revenue || b.listings - a.listings);
  const soldSections = sections.filter((s) => s.orders > 0).length;
  const listedSections = sections.filter((s) => s.listings > 0).length;
  const topListings = Math.max(1, ...sections.map((s) => s.listings));

  // Orders per week, oldest first.
  const weekly = new Array<number>(WEEKS).fill(0);
  for (const o of good) {
    const w = Math.floor((Date.now() - new Date(o.order_date ?? 0).getTime()) / (7 * 86_400_000));
    if (w >= 0 && w < WEEKS) weekly[WEEKS - 1 - w]++;
  }
  const weeklyTop = Math.max(1, ...weekly);
  const markets = byMarketplace(orders);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div>
        <Link href="/dashboard/scorecard" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-800">
          <ArrowLeft className="w-4 h-4" /> Scorecard
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3 mt-2">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{row.name || 'Unnamed event'}</h1>
            <p className="text-sm text-slate-500 mt-1">
              {[row.venue, row.type, date(row.date)].filter(Boolean).join(' · ')}
              {row.daysOut != null && <> · {row.daysOut < 0 ? 'passed' : row.daysOut === 0 ? 'today' : `in ${row.daysOut} days`}</>}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Active since {date(row.addedAt)}{row.daysActive != null && ` (${row.daysActive} day${row.daysActive === 1 ? '' : 's'})`}
              {row.markups && (row.markups.standard === row.markups.resale && row.markups.resale === row.markups.broker ? ` · ${row.markups.standard}% markup` : ` · markup: standard ${row.markups.standard}%, resale ${row.markups.resale}%, broker resale ${row.markups.broker}%`)}. Orders before that date cannot exist for this event.
              {row.isNew && <span className="ml-1 font-medium text-sky-700">New: activated under a week ago, too early to judge.</span>}
            </p>
          </div>
          <Link href={`/dashboard/events/${row.id}`} className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">
            Event settings <ExternalLink className="w-4 h-4" />
          </Link>
        </div>
      </div>

      <p className="text-sm text-slate-700">
        {row.orders === 0
          ? `No sale in ${row.daysActive ?? 0} days of listing.`
          : `${row.orders} sale${row.orders === 1 ? '' : 's'} since it was listed, the last ${row.lastOrderAt ? date(row.lastOrderAt) : '—'}.`}
        {listedSections > 0 && <> We list tickets in {num(listedSections)} sections; {soldSections === 0 ? 'none has sold yet' : `${num(soldSections)} ${soldSections === 1 ? 'has' : 'have'} sold`}.</>}
      </p>

      <section aria-label="Summary" className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Tile label="Sales" value={num(row.orders)} note={row.lastOrderAt ? `last ${date(row.lastOrderAt)}` : 'none yet'} />
        <Tile label="Average sale" value={row.orders ? money(row.avgSale) : '—'} note={row.orders ? `about ${(row.seats / row.orders).toFixed(1)} seats` : 'no sales yet'} />
        <Tile label="Listed now" value={num(row.listings)} note={`groups of seats, ${num(inventory.reduce((n, s) => n + s.seats, 0))} seats in all`} />
        <Tile label="Sections that sold" value={`${soldSections} of ${listedSections}`} note="sections we list tickets in" />
        <Tile label="Sales that failed" value={row.failed ? `${Math.round(row.failRate)}%` : '0'} note={row.failed > 0 ? `${row.failed} could not be delivered` : 'none'} tone={row.failed > 0 ? 'border-red-200 bg-red-50/60' : undefined} />
      </section>

      {/* Stock over time, from the daily snapshots */}
      <section aria-label="Stock over time" className="bg-white rounded-xl border border-slate-200 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Stock over time</h2>
          {stock && (
            <p className={`text-sm font-medium ${stock.trend === 'down' ? 'text-amber-700' : stock.trend === 'up' ? 'text-sky-700' : 'text-slate-600'}`}>
              Seats {stock.trend === 'flat' ? 'about the same' : `${stock.pct > 0 ? '+' : ''}${Math.round(stock.pct)}%`} in {stock.days} {stock.days === 1 ? 'day' : 'days'}
              {row.orders === 0 && (stock.trend === 'down' ? ': may be selling elsewhere, not from us' : stock.trend === 'flat' ? ': little demand' : '')}
            </p>
          )}
        </div>
        {snapshots.length === 0 ? (
          <p className="text-sm text-slate-500 mt-2">No daily snapshot yet. The first is taken within the hour after the server starts, then once a day.</p>
        ) : (
          <div className="overflow-x-auto mt-3">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 border-b border-slate-100">
                  <th scope="col" className="py-2 pr-4">Day</th>
                  <th scope="col" className="py-2 pr-4 w-1/3">Seats</th>
                  <th scope="col" className="py-2 pr-4 text-right">Listings</th>
                  <th scope="col" className="py-2 pr-4 text-right whitespace-nowrap">Our avg price</th>
                  <th scope="col" className="py-2 pr-4 text-right whitespace-nowrap">TM avg cost</th>
                  <th scope="col" className="hidden md:table-cell py-2 text-right">Sections</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[...snapshots].reverse().slice(0, 30).map((x) => (
                  <tr key={x.date}>
                    <td className="py-2 pr-4 whitespace-nowrap text-slate-700">{date(x.date)}</td>
                    <td className="py-2 pr-4">
                      <div className="flex items-center gap-2">
                        <span className="w-14 text-right tabular-nums font-medium text-slate-900">{num(x.seats)}</span>
                        <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
                          <div className="h-full rounded-full bg-indigo-400" style={{ width: `${(x.seats / mostSeats) * 100}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums text-slate-700">{num(x.listings)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-slate-700">{x.avgPrice == null ? '—' : money(x.avgPrice)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-slate-500">{x.avgCost == null ? '—' : money(x.avgCost)}</td>
                    <td className="hidden md:table-cell py-2 text-right tabular-nums text-slate-500">{num(x.sections)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid lg:grid-cols-3 gap-4">
        <section className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5">
          <h2 className="text-sm font-semibold text-slate-800">Sales per week</h2>
          <p className="text-xs text-slate-500 mt-0.5">The last {WEEKS} weeks, oldest on the left</p>
          {good.length === 0 ? (
            <p className="text-sm text-slate-500 mt-6">No sales for this event yet.</p>
          ) : (
            <ol className="flex items-end gap-2 h-32 mt-4" aria-label={`Orders per week for the last ${WEEKS} weeks`}>
              {weekly.map((v, i) => (
                <li key={i} className="flex-1 flex flex-col items-center justify-end gap-1 h-full">
                  <span className="text-[11px] tabular-nums text-slate-600">{v > 0 ? v : ''}</span>
                  <span className="w-full rounded-t" style={{ height: `${v === 0 ? 2 : Math.max(6, (v / weeklyTop) * 88)}px`, background: v === 0 ? '#e2e8f0' : '#9333ea' }} />
                  <span className="text-[10px] text-slate-400">{WEEKS - 1 - i === 0 ? 'now' : `-${WEEKS - 1 - i}w`}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="bg-white rounded-xl border border-slate-200 p-5">
          <h2 className="text-sm font-semibold text-slate-800">Where it sold</h2>
          <p className="text-xs text-slate-500 mt-0.5">Which website the buyers used</p>
          {markets.length === 0 ? (
            <p className="text-sm text-slate-500 mt-6">Nothing sold yet.</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {markets.map((m) => (
                <li key={m.key}>
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium text-slate-700">{m.key}</span>
                    <span className="tabular-nums text-slate-600">{Math.round(m.orderShare)}% · {m.orders} sale{m.orders === 1 ? '' : 's'}{m.failed > 0 && <span className="text-red-600"> · {m.failed} failed</span>}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 mt-1 overflow-hidden" aria-hidden>
                    <div className="h-full rounded-full bg-purple-500" style={{ width: `${m.orderShare}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-800">Section by section</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            For each section: what we are offering now, and what has sold. Green rows have sold.
            A section with lots listed and no sales is either priced too high or not wanted.
          </p>
        </div>
        <div className="overflow-x-auto max-h-[640px] overflow-y-auto">
          <table className="min-w-full text-sm">
            <caption className="sr-only">Listings and orders by section</caption>
            <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
              <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                <th scope="col" className="px-4 py-3">Section</th>
                <th scope="col" className="px-4 py-3 whitespace-nowrap">Part of venue</th>
                <th scope="col" className="px-4 py-3 w-44 whitespace-nowrap">Listed now</th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">Our price per seat</th>
                <th scope="col" className="px-4 py-3 text-right">Sales</th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">Seats sold</th>
                <th scope="col" className="px-4 py-3 text-right whitespace-nowrap">Sold for, per seat</th>
                <th scope="col" className="px-4 py-3 whitespace-nowrap">Last sale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sections.map((s) => (
                <tr key={s.section} className={s.orders > 0 ? 'bg-green-50/40' : undefined}>
                  <th scope="row" className="px-4 py-2.5 text-left font-semibold text-slate-800 whitespace-nowrap">{s.section}</th>
                  <td className="px-4 py-2.5 text-xs text-slate-500 whitespace-nowrap">{levelOf(s.section)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
                        <div className="h-full rounded-full bg-slate-400" style={{ width: `${(s.listings / topListings) * 100}%` }} />
                      </div>
                      <span className="w-12 text-right tabular-nums text-slate-700">{s.listings ? num(s.listings) : '—'}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700 whitespace-nowrap">
                    {s.listings ? <>{money(s.avgPrice)} <span className="text-xs text-slate-400">from {money(s.minPrice)}</span></> : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-slate-800">
                    {s.orders || <span className="font-normal text-slate-300">0</span>}
                    {s.failed > 0 && <span className="text-xs font-normal text-red-600"> +{s.failed} failed</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{s.seatsSold || '—'}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{s.seatsSold ? money(s.revenue / s.seatsSold) : '—'}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 whitespace-nowrap">{s.last ? date(new Date(s.last)) : '—'}</td>
                </tr>
              ))}
              {sections.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-sm text-slate-500">No listings and no orders for this event.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {orders.length > 0 && (
        <section className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h2 className="text-sm font-semibold text-slate-800">Every sale</h2>
            <p className="text-xs text-slate-500 mt-0.5">Newest first{orders.length > 50 && `, the latest 50 of ${orders.length}`}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <caption className="sr-only">Orders for this event</caption>
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  <th scope="col" className="px-4 py-3">Sold on</th>
                  <th scope="col" className="px-4 py-3">Section · Row</th>
                  <th scope="col" className="px-4 py-3 text-right">Seats</th>
                  <th scope="col" className="px-4 py-3 text-right">Per seat</th>
                  <th scope="col" className="px-4 py-3">Website</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orders.slice(0, 50).map((o, i) => (
                  <tr key={i}>
                    <td className="px-4 py-2.5 text-slate-700 whitespace-nowrap">{date(o.order_date, true)}</td>
                    <td className="px-4 py-2.5 text-slate-800 whitespace-nowrap">{o.section || '—'} · {o.row || '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{o.quantity ?? '—'}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">{o.unit_price != null ? money(o.unit_price) : '—'}</td>
                    <td className="px-4 py-2.5 text-slate-700">{o.marketplace || '—'}</td>
                    <td className="px-4 py-2.5">
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${isFailed(o.status) ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-800'}`}>
                        {String(o.status ?? 'unknown').replace(/_/g, ' ')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function Tile({ label, value, note, tone }: { label: string; value: string; note: string; tone?: string }) {
  return (
    <div className={`rounded-xl border p-4 ${tone ?? 'border-slate-200 bg-white'}`}>
      <p className="text-xs font-medium text-slate-600">{label}</p>
      <p className="text-2xl font-bold text-slate-900 mt-1.5 tabular-nums">{value}</p>
      <p className="text-xs text-slate-500 mt-0.5">{note}</p>
    </div>
  );
}
