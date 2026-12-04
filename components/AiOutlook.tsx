import Link from 'next/link';
import { Target, TrendingUp } from 'lucide-react';
import { openOrderRisks, riskyLines, nlaSourcesNow } from '@/lib/nlaRisk';
import { marketName } from '@/lib/nlaModel';
import type { Segment } from '@/lib/sellModel';
import { RateByWeek, RateBars } from '@/components/NlaCharts';
import { SellingDays } from '@/components/TrendCharts';
import { sellingOutlook, type EventOutlook } from '@/lib/sellForecast';
import { predictionRecord } from '@/lib/learningRecord';

/**
 * The two things the business is after, from this account's own orders and listings. Fewer NLAs: the open orders
 * most likely to end as one (lib/nlaModel) and where the last 60 days of NLAs came from. More orders: where a
 * listing brings orders, and the events selling much faster or slower than events like them (lib/sellModel).
 */
const pct = (p: number) => `${p > 0 && p < 0.01 ? '<1' : Math.round(p * 100)}%`;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '');
const times = (x: number) => (x >= 10 ? `${Math.round(x)}×` : `${x.toFixed(1)}×`);
// Standard seats can be switched off with a huge markup: those are left out of the range
const markupText = (e: EventOutlook) => { const m = Object.values(e.markup).filter((v) => v <= 100), lo = Math.min(...m), hi = Math.max(...m); return !m.length ? '' : ` · ${lo === hi ? lo : `${lo}–${hi}`}% markup`; };
const markupDetail = (e: EventOutlook) => `Markup: standard ${e.markup.standard}%, resale ${e.markup.resale}%, broker resale ${e.markup.broker}%.`;

/** What the two columns of a list are, so a bare percentage is never left unexplained */
const Cap = ({ left, right }: { left: string; right: string }) => (
  <div className="mt-3 flex justify-between gap-3 text-[11px] font-medium text-slate-400"><span>{left}</span><span className="shrink-0">{right}</span></div>
);

const share = (a: number, b: number) => (b ? `${a / b > 0 && a / b < 0.01 ? '<1' : Math.round((100 * a) / b)}%` : '–');
const rate = (nlas: number, orders: number) => (orders ? `${((100 * nlas) / orders).toFixed(nlas / orders < 0.1 ? 1 : 0)}%` : '–');
const shop = (m: string) => (marketName(m) === 'this marketplace' ? m.replace(/_/g, ' ') : marketName(m));
const DAYS: Record<string, string> = { '0-1': 'Last day', '1-3': '1–3 days before', '3-7': '3–7 days', '7-14': '1–2 weeks', '14-30': '2–4 weeks', '30-60': '1–2 months', '60+': 'Over 2 months' };

/** How hard a listing works in each group: orders a day from 1,000 listings, one bar a row, the strong groups green and the idle ones red */
function Earn({ title, rows, total, name }: { title: string; rows: Segment[]; total: { listingDays: number; orders: number }; name: (k: string) => string }) {
  const per = (g: { orders: number; listingDays: number }) => (g.listingDays ? (1000 * g.orders) / g.listingDays : 0);
  const avg = per(total), top = Math.max(...rows.map(per), 0.01);
  return (
    <table className="mt-4 w-full text-sm">
      <thead><tr className="text-[11px] font-medium text-slate-400"><th className="text-left font-medium w-[30%]">{title}</th>
        <th className="text-left font-medium" title="Out of every 1,000 listings on sale in this group, how many take an order in a day">Orders a day from 1,000 listings</th>
        <th className="text-right font-medium pl-3">Listings · orders</th></tr></thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((g) => {
          const v = per(g), tone = v > avg * 1.5 ? 'good' : v < avg / 2 ? 'bad' : 'plain';
          return (
            <tr key={g.key}>
              <td className="py-2 text-slate-700">{name(g.key)}</td>
              <td className="py-2">
                <span className="flex items-center gap-2">
                  <span className="h-2 rounded-full bg-slate-100 flex-1 overflow-hidden"><span className={`block h-full rounded-full ${tone === 'good' ? 'bg-emerald-500' : tone === 'bad' ? 'bg-rose-400' : 'bg-slate-400'}`} style={{ width: `${Math.max(v > 0 ? 2 : 0, (v / top) * 100)}%` }} /></span>
                  <span className={`w-10 text-right tabular-nums font-semibold ${tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-700' : 'text-slate-800'}`}>{v.toFixed(2)}</span>
                </span>
              </td>
              <td className="py-2 pl-3 text-right text-xs tabular-nums text-slate-500 whitespace-nowrap" title={`${share(g.listingDays, total.listingDays)} of our listings bring ${share(g.orders, total.orders)} of our orders`}>{share(g.listingDays, total.listingDays)} · {share(g.orders, total.orders)}</td>
            </tr>);
        })}
      </tbody>
    </table>
  );
}

/** `bare`: the cards alone, for a page that gives them its own heading */
export default async function AiOutlook({ orders = true, events = true, bare = false }: { orders?: boolean; events?: boolean; bare?: boolean }) {
  const [risks, lines, sources, outlook, record] = await Promise.all([orders ? openOrderRisks(8) : null, orders ? riskyLines(6) : null, orders ? nlaSourcesNow() : null, events ? sellingOutlook() : null, orders ? predictionRecord() : null]);
  const flagged = record ? { orders: record.nla.high.orders + record.nla.medium.orders, nlas: record.nla.high.nlas + record.nla.medium.nlas } : null;
  if (!risks && !outlook && !events) return null;
  const all = outlook?.events ?? [];
  const ahead = all.filter((e) => e.verdict === 'ahead').sort((a, b) => b.pace - a.pace);
  const behind = all.filter((e) => e.verdict === 'behind').sort((a, b) => a.pace - b.pace);
  const earn = outlook?.earn, kinds = earn?.kinds.filter((k) => k.listingDays / earn.listingDays >= 0.01).slice(0, 7) ?? [];
  // The sentence under the table: how much stock sits further out than a month, and how little it brings
  const far = earn?.days.filter((d) => d.key === '30-60' || d.key === '60+').reduce((n, d) => ({ l: n.l + d.listingDays, o: n.o + d.orders }), { l: 0, o: 0 });
  const week = earn?.days.filter((d) => ['0-1', '1-3', '3-7'].includes(d.key)).reduce((n, d) => ({ l: n.l + d.listingDays, o: n.o + d.orders }), { l: 0, o: 0 });
  const causes = sources && sources.nlas > 0 ? ([
    ['removed', 'Sold after we had removed the listing', 'The listing was out of our CSV but still on sale on the marketplace. The faster a removal reaches the marketplace, the fewer of these.'],
    ['row', 'Sold in a row that had sold in the 24 hours before', 'After one sale in a row, the other seats listed there are often gone too.'],
    ['none', 'No warning sign', 'An ordinary listing still in our CSV: nothing about the order set it apart. Why the seats were gone is not on record.'],
  ] as const).map(([k, label, why]) => ({ label, why: k === 'removed' && sources.removedOn.length ? `${why} Most came in on ${sources.removedOn.slice(0, 3).map((m) => `${shop(m.market)} (${m.orders})`).join(', ')}.` : why, ...sources.causes[k] })).filter((c) => c.orders > 0) : [];
  // The one-sentence finding above each NLA chart. A group needs 50 orders before it can be called the worst.
  const worst = <T extends { orders: number; nlas: number }>(rows: T[]) => [...rows].filter((r) => r.orders >= 50 && r.nlas > 0).sort((x, y) => y.nlas / y.orders - x.nlas / x.orders)[0];
  const add = (ws: Array<{ orders: number; nlas: number }>) => ws.reduce((n, w) => ({ orders: n.orders + w.orders, nlas: n.nlas + w.nlas }), { orders: 0, nlas: 0 });
  // The newest week is left out: its NLAs are still being recorded
  const recent = add(sources?.weeks.slice(-5, -1) ?? []), earlier = add(sources?.weeks.slice(-9, -5) ?? []);
  const move = recent.orders && earlier.orders && earlier.nlas ? (recent.nlas / recent.orders) / (earlier.nlas / earlier.orders) : null;
  const found = sources && sources.nlas > 0 ? {
    trend: move == null ? null : `${move <= 0.85 ? 'Going down' : move >= 1.15 ? 'Going up' : 'About the same'}: ${rate(recent.nlas, recent.orders)} in the four weeks up to a week ago, ${rate(earlier.nlas, earlier.orders)} in the four weeks before that.`,
    market: (() => {
      const top = worst(sources.markets), most = [...sources.markets].sort((x, y) => y.nlas - x.nlas)[0];
      if (!top) return null;
      return `${shop(top.market)} fails most often: ${rate(top.nlas, top.orders)}.${most && most.market !== top.market ? ` Most NLAs come in on ${shop(most.market)}: ${most.nlas}.` : ''}`;
    })(),
    lead: (() => { const w = worst(sources.lead); return w ? `Orders placed ${w.key.charAt(0).toLowerCase()}${w.key.slice(1)} before the event fail most often: ${rate(w.nlas, w.orders)}.` : null; })(),
    qty: (() => { const w = worst(sources.qty); return w ? `Orders of ${w.key} fail most often: ${rate(w.nlas, w.orders)}.` : null; })(),
    worstMarket: worst(sources.markets)?.market, worstLead: worst(sources.lead)?.key, worstQty: worst(sources.qty)?.key,
  } : null;
  const say = 'mt-1 text-sm text-slate-700';
  const head = 'text-sm font-semibold text-slate-900', sub = 'mt-0.5 text-xs text-slate-500', row = 'flex items-baseline justify-between gap-3 py-1.5 text-sm';
  const card = 'bg-white rounded-2xl ring-1 ring-slate-200/80 overflow-hidden';
  const top = 'px-5 sm:px-6 py-4 border-b border-slate-100 flex flex-wrap items-baseline gap-x-3 gap-y-1';
  const goal = 'text-lg font-semibold tracking-tight text-slate-950', answer = 'text-sm text-slate-600 sm:ml-auto', big = 'text-2xl font-semibold tabular-nums tracking-tight mr-1';
  const pace = (e: EventOutlook, cls: string) => (
    <li key={e.id}><Link href={`/dashboard/scorecard/${e.id}`} className={`${row} hover:bg-slate-50 -mx-2 px-2 rounded-lg`} title={markupDetail(e)}>
      <span className="min-w-0"><span className="block truncate text-slate-700">{e.name} <span className="text-xs text-slate-400">{day(e.eventAt)}{markupText(e)}</span></span>
        <span className="block text-xs text-slate-500">{e.actual} {e.actual === 1 ? 'order' : 'orders'} in the last {e.days} days; events like it took {e.expected < 10 ? e.expected.toFixed(1) : Math.round(e.expected)}</span></span>
      <span className={`shrink-0 tabular-nums font-semibold ${cls}`}>{times(e.pace)}</span>
    </Link></li>
  );

  const paceList = (rows: EventOutlook[], cls: string) => (
    <>
      <ul className="divide-y divide-slate-100">
        {rows.slice(0, 5).map((e) => pace(e, cls))}
        {!rows.length && <li className="py-1.5 text-xs text-slate-400">None right now</li>}
      </ul>
      {rows.length > 5 && (
        <details className="group/more">
          <summary className="cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden py-1.5 text-xs font-medium text-indigo-700 hover:underline">
            <span className="group-open/more:hidden">Show the other {rows.length - 5}</span><span className="hidden group-open/more:inline">Show fewer</span>
          </summary>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">{rows.slice(5).map((e) => pace(e, cls))}</ul>
        </details>
      )}
    </>
  );

  return (
    <section id={bare ? undefined : 'ai'} aria-label={orders ? 'NLA analysis' : 'Orders analysis'} className={`scroll-mt-32 space-y-4 ${bare ? '' : 'pt-4'}`}>
      {!bare && <div>
        <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-950">NLA and orders: the analysis</h2>
        <p className="mt-1 text-sm text-slate-500">Counted from this account&rsquo;s own orders and listings, and updated by itself as new ones arrive. Click any line to open it.</p>
      </div>}

      {orders && (
        <div className={card}>
          <div className={top}>
            <Target className="w-5 h-5 text-rose-600 shrink-0 self-center" aria-hidden />
            <h3 className={goal}>{bare ? 'The last 12 weeks' : 'NLA analysis: what brings NLA orders'}</h3>
            {sources && sources.orders > 0 && <p className={answer}><span className={`${big} ${sources.nlas ? 'text-rose-700' : 'text-emerald-700'}`}>{rate(sources.nlas, sources.orders)}</span> of settled orders ended as NLA in the last 12 weeks: {sources.nlas} of {sources.orders.toLocaleString('en-US')}</p>}
          </div>
          <div className="px-5 sm:px-6 py-5 grid gap-8 lg:grid-cols-2 [&>div]:min-w-0">
            <div>
              <h4 className={head}>Open orders to buy first</h4>
              {!risks ? <p className={sub}>Could not be read just now.</p> : (
                <>
                  <p className={sub}>{risks.high + risks.medium ? `${risks.high} high risk and ${risks.medium} medium, of ${risks.open} open orders. The longer they wait, the more likely the seats are gone.` : `None of the ${risks.open} open orders looks risky right now.`}</p>
                  {risks.top.length > 0 && <Cap left="Order" right="Chance it ends as NLA" />}
                  <ul className="mt-1 divide-y divide-slate-100">
                    {risks.top.map((r) => (
                      <li key={r.orderId}>
                        <Link href={`/dashboard/scorecard/orders/${encodeURIComponent(r.orderId)}`} className={`${row} hover:bg-slate-50 -mx-2 px-2 rounded-lg`} title={r.basis}>
                          <span className="min-w-0"><span className="block truncate text-slate-700">{r.eventName || r.orderId}</span>
                            <span className="block truncate text-xs text-slate-500">{r.reasons.slice(0, 2).join('; ').replace(/ \([\d.]+× the odds\)/g, '') || 'several small signs together'}</span></span>
                          <span className={`shrink-0 tabular-nums font-semibold ${r.level === 'high' ? 'text-rose-700' : 'text-amber-700'}`}>{pct(r.chance)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <Link href="/dashboard/orders" className="mt-2 inline-block text-xs font-medium text-indigo-700 hover:underline">See all open orders</Link>
                  {record && flagged && flagged.orders > 0 && (
                    <p className={`${sub} mt-2`}>How this flag has done since {day(record.since)}: {flagged.nlas} of {flagged.orders} flagged orders ended as NLA, against {record.nla.none.nlas} of {record.nla.none.orders.toLocaleString('en-US')} not flagged.</p>
                  )}
                </>
              )}
            </div>

            <div>
              <h4 className={head}>What was behind each NLA</h4>
              {!sources ? <p className={sub}>Could not be read just now.</p> : !sources.nlas ? <p className={sub}>No NLA among the {sources.orders.toLocaleString('en-US')} orders settled in the last 12 weeks.</p> : (
                <>
                  <p className={sub}>Each of the {sources.nlas} NLAs is counted under one cause.</p>
                  <Cap left="Cause" right="Share of NLAs · how often such an order fails" />
                  <ul className="mt-1 divide-y divide-slate-100">
                    {causes.map((c) => (
                      <li key={c.label} className={row} title={c.why}>
                        <span className="min-w-0"><span className="block text-slate-700">{c.label}</span><span className="block text-xs text-slate-500">{c.why}</span></span>
                        <span className="shrink-0 text-right tabular-nums"><span className="block font-semibold text-slate-900">{share(c.nlas, sources.nlas)}</span><span className={`block text-xs ${c.nlas / c.orders >= 0.05 ? 'text-rose-700 font-medium' : 'text-slate-500'}`}>{c.nlas} of {c.orders.toLocaleString('en-US')} fail ({rate(c.nlas, c.orders)})</span></span>
                      </li>
                    ))}
                  </ul>
                  {lines && lines.top.length > 0 && (
                    <>
                      <p className="mt-3 text-xs font-medium text-slate-700">Still listed in a row that sold in the last 24 hours: check these seats, or pull them</p>
                      <ul className="divide-y divide-slate-100">
                        {lines.top.map((l) => (
                          <li key={l.inventoryId}>
                            <Link href={`/dashboard/scorecard/orders/${encodeURIComponent(l.soldOrderId)}`} className={`${row} hover:bg-slate-50 -mx-2 px-2 rounded-lg`} title={`The chance this line ends as an NLA if it sells now. Opens the order that sold in this row.\n${l.basis}`}>
                              <span className="min-w-0 truncate text-slate-700">{l.eventName} <span className="text-xs text-slate-400">section {l.section}, row {l.row}, {l.quantity} at ${Math.round(l.price)}</span></span>
                              <span className={`shrink-0 tabular-nums font-semibold ${l.level === 'high' ? 'text-rose-700' : 'text-amber-700'}`}>{pct(l.chance)}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
          {sources && found && (
            <div className="px-5 sm:px-6 py-5 border-t border-slate-100 grid gap-8 lg:grid-cols-3 [&>div]:min-w-0">
              <div>
                <h4 className={head}>Is it getting better?</h4>
                {found.trend && <p className={say}>{found.trend}</p>}
                <p className={sub}>Share of each week&rsquo;s settled orders that ended as NLA. The newest week can still rise: an NLA can take two days to be recorded.</p>
                <div className="mt-3"><RateByWeek data={sources.weeks.map((w) => ({ label: day(w.start), orders: w.orders, nlas: w.nlas }))} /></div>
              </div>
              <div>
                <h4 className={head}>Which marketplace</h4>
                {found.market && <p className={say}>{found.market}</p>}
                <div className="mt-3"><RateBars mark={found.worstMarket ? shop(found.worstMarket) : undefined} data={sources.markets.slice(0, 8).map((m) => ({ label: shop(m.market), orders: m.orders, nlas: m.nlas }))} labelWidth={128} /></div>
                <p className={sub}>Marketplaces with fewer than 50 orders are left out.</p>
              </div>
              <div>
                <h4 className={head}>How close to the event</h4>
                {found.lead && <p className={say}>{found.lead}</p>}
                <div className="mt-3"><RateBars mark={found.worstLead} data={sources.lead.filter((l) => l.orders > 0).map((l) => ({ label: l.key, orders: l.orders, nlas: l.nlas }))} /></div>
                <h4 className={`${head} mt-5`}>How many tickets</h4>
                {found.qty && <p className={say}>{found.qty}</p>}
                <div className="mt-2"><RateBars mark={found.worstQty} data={sources.qty.filter((q) => q.orders > 0).map((q) => ({ label: q.key, orders: q.orders, nlas: q.nlas }))} /></div>
              </div>
            </div>
          )}
        </div>
      )}

      {events && (
        <div className={card}>
          <div className={top}>
            <TrendingUp className="w-5 h-5 text-emerald-600 shrink-0 self-center" aria-hidden />
            <h3 className={goal}>{bare ? 'Our listings against our orders' : 'Orders analysis: what brings orders'}</h3>
            {week && earn && earn.orders > 0 && <p className={answer}><span className={`${big} text-slate-950`}>{share(week.o, earn.orders)}</span> of orders come in an event&rsquo;s last 7 days, from {share(week.l, earn.listingDays)} of our listings</p>}
          </div>
          {!outlook || !earn ? <p className="px-5 sm:px-6 py-5 text-sm text-slate-500">Not enough daily listing history on this account to learn from yet.</p> : (
            <div className="px-5 sm:px-6 py-5 grid gap-8 lg:grid-cols-2 [&>div]:min-w-0">
              <div>
                <h4 className={head}>What to list: where a listing brings orders</h4>
                <p className={sub}>Since {day(outlook.since)}. A longer bar means a listing there sells more often. Green: well above our average. Red: well below. The last column is the group&rsquo;s share of our listings, then of our orders.</p>
                <Earn title="Days to the event" rows={earn.days} total={earn} name={(k) => DAYS[k] ?? k} />
                <Earn title="Kind of event" rows={kinds} total={earn} name={(k) => k} />
                {far && week && earn.orders > 0 && (
                  <p className="mt-3 text-xs text-slate-600">{share(week.o, earn.orders)} of orders come in the last 7 days before an event, from {share(week.l, earn.listingDays)} of the listings. Events more than a month away hold {share(far.l, earn.listingDays)} of the listings and bring {share(far.o, earn.orders)} of the orders: adding events that take place soon brings more than adding ones far out.</p>
                )}
              </div>

              <div id="price" className="scroll-mt-32">
                <h4 className={head}>Is the price right?</h4>
                <p className={sub}>Each event against events like it (same kind, days to go, price and size). 3.0× means three times their orders.</p>
                <p className="mt-3 text-xs font-medium text-emerald-800">{ahead.length} selling much faster than similar events: check whether the markup can go up</p>
                {paceList(ahead, 'text-emerald-700')}
                <p className="mt-3 text-xs font-medium text-rose-800">{behind.length} selling much slower than similar events: check the price, or demand is low</p>
                {paceList(behind, 'text-rose-700')}
                <p className={`${sub} mt-3`}>These lists show which events to look at, not what price to set: a best markup cannot be read from our data.</p>
              </div>
              {earn.daily.length > 2 && (
                <div className="lg:col-span-2">
                  <h4 className={head}>Share of our events that take an order each day</h4>
                  <p className={sub}>Of the events on sale that day, how many took at least one order that same day. Hover a day for the counts.</p>
                  <div className="mt-3"><SellingDays data={earn.daily.map((d) => ({ label: day(`${d.date}T12:00:00Z`), listed: d.listed, selling: d.selling }))} /></div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

    </section>
  );
}
