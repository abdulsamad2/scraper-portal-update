import Link from 'next/link';
import { BrainCircuit } from 'lucide-react';
import { openOrderRisks, riskyLines } from '@/lib/nlaRisk';
import { sellingOutlook, type EventOutlook } from '@/lib/sellForecast';
import { predictionRecord } from '@/lib/learningRecord';

/**
 * What the portal's own learning models say right now: the open orders most likely to end as an NLA (lib/nlaModel),
 * the events most likely to sell this week, and the events selling much faster or slower than events like them
 * (lib/sellModel). Both models learn from this account's own orders and listings and are refitted as they grow.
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

export default async function AiOutlook({ orders = true, events = true }: { orders?: boolean; events?: boolean }) {
  const [risks, lines, outlook, record] = await Promise.all([orders ? openOrderRisks(5) : null, orders ? riskyLines(6) : null, events ? sellingOutlook() : null, predictionRecord()]);
  const flagged = record ? { orders: record.nla.high.orders + record.nla.medium.orders, nlas: record.nla.high.nlas + record.nla.medium.nlas } : null;
  if (!risks && !outlook && !events) return null;
  const all = outlook?.events ?? [];
  const likely = [...all].sort((a, b) => b.chance - a.chance).slice(0, 6);
  const ahead = all.filter((e) => e.verdict === 'ahead').sort((a, b) => b.pace - a.pace).slice(0, 5);
  const behind = all.filter((e) => e.verdict === 'behind').sort((a, b) => a.pace - b.pace).slice(0, 5);
  const forecast = all.reduce((n, e) => n + e.next7, 0);
  const top = outlook?.check?.[0];
  const head = 'text-sm font-semibold text-slate-900', sub = 'mt-0.5 text-xs text-slate-500', row = 'flex items-baseline justify-between gap-3 py-1.5 text-sm';

  return (
    <section aria-label="What the models expect" className="bg-white rounded-xl ring-1 ring-slate-200 overflow-hidden">
      <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex items-center gap-3">
        <BrainCircuit className="w-5 h-5 text-slate-400 shrink-0" aria-hidden />
        <div>
          <h2 className="text-base font-semibold text-slate-900">What the AI expects</h2>
          <p className="text-sm text-slate-500">Predictions learned from this account&rsquo;s own orders and listings. They update by themselves as new orders arrive. Click any line to open it.</p>
        </div>
      </div>

      <div className="p-5 sm:p-6 grid gap-6 lg:grid-cols-2">
        {orders && (
          <div>
            <h3 className={head}>Open orders at risk of NLA</h3>
            {!risks ? <p className={sub}>Could not be read just now.</p> : (
              <>
                <p className={sub}>{risks.high + risks.medium ? `${risks.high} high risk and ${risks.medium} medium, of ${risks.open} open orders. Buy these first: the longer they wait, the more likely the seats are gone.` : `None of the ${risks.open} open orders looks risky right now.`}</p>
                {risks.top.length > 0 && <Cap left="Order" right="Chance it ends as NLA" />}
                <ul className="mt-1 divide-y divide-slate-100">
                  {risks.top.map((r) => (
                    <li key={r.orderId}>
                      <Link href={`/dashboard/scorecard/orders/${encodeURIComponent(r.orderId)}`} className={`${row} hover:bg-slate-50 -mx-2 px-2 rounded-lg`} title={`${r.reasons.join('; ') || 'Several small signs together'}.\n${r.basis}`}>
                        <span className="min-w-0 truncate text-slate-700">{r.eventName || r.orderId}</span>
                        <span className={`shrink-0 tabular-nums font-semibold ${r.level === 'high' ? 'text-rose-700' : 'text-amber-700'}`}>{pct(r.chance)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <Link href="/dashboard/orders" className="mt-2 inline-block text-xs font-medium text-indigo-700 hover:underline">See all open orders</Link>
              </>
            )}
          </div>
        )}

        {orders && (
          <div>
            <h3 className={head}>Listed seats at risk of NLA</h3>
            {!lines ? <p className={sub}>Could not be read just now.</p> : (
              <>
                <p className={sub}>{lines.high + lines.medium
                  ? `When a row sells, the other seats listed in that row are the ones most often gone. ${lines.high} high risk and ${lines.medium} medium, of ${lines.lines} listings still on sale in the ${lines.rows} rows that sold in the last 24 hours. Check the seats are still there, or pull them.`
                  : `When a row sells, the other seats listed in that row are the ones most often gone. Right now none of the ${lines.lines} listings still on sale in the ${lines.rows} rows that sold in the last 24 hours looks risky.`}</p>
                {lines.top.length > 0 && <Cap left="Seats still on sale" right="Chance of NLA if they sell" />}
                <ul className="mt-1 divide-y divide-slate-100">
                  {lines.top.map((l) => (
                    <li key={l.inventoryId}>
                      <Link href={`/dashboard/scorecard/orders/${encodeURIComponent(l.soldOrderId)}`} className={`${row} hover:bg-slate-50 -mx-2 px-2 rounded-lg`} title={`The chance this line ends as an NLA if it sells now. ${l.reasons.join('; ') || 'Several small signs together'}.\nOpens the order that sold in this row.\n${l.basis}`}>
                        <span className="min-w-0 truncate text-slate-700">{l.eventName} <span className="text-xs text-slate-400">section {l.section}, row {l.row}, {l.quantity} at ${Math.round(l.price)}</span></span>
                        <span className={`shrink-0 tabular-nums font-semibold ${l.level === 'high' ? 'text-rose-700' : 'text-amber-700'}`}>{pct(l.chance)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        {events && (
          <div>
            <h3 className={head}>Most likely to sell in the next 7 days</h3>
            {!outlook ? <p className={sub}>Not enough daily listing history on this account to learn from yet.</p> : (
              <>
                <p className={sub}>About {Math.round(forecast).toLocaleString('en-US')} orders expected in total across {all.length.toLocaleString('en-US')} events on sale. These are the surest.</p>
                <Cap left="Event" right="Chance of an order" />
                <ul className="mt-1 divide-y divide-slate-100">
                  {likely.map((e) => (
                    <li key={e.id}>
                      <Link href={`/dashboard/scorecard/${e.id}`} className={`${row} hover:bg-slate-50 -mx-2 px-2 rounded-lg`} title={`About ${e.next7.toFixed(1)} orders expected in the next 7 days. Sold ${e.actual} in the last ${e.days} days; events like it sold ${e.expected.toFixed(1)}.`}>
                        <span className="min-w-0 truncate text-slate-700">{e.name} <span className="text-xs text-slate-400">{day(e.eventAt)}</span></span>
                        <span className="shrink-0 tabular-nums font-semibold text-emerald-700">{e.chance > 0.85 ? "85%+" : pct(e.chance)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        {events && outlook && (
          <div>
            <h3 className={head}>Is the price right?</h3>
            <p className={sub}>Each event&rsquo;s sales against events like it (same kind, days to go, price and size). 3.0× means three times the usual sales; 0.3× means a third.</p>
            <Cap left="Event and its markup" right="Sales vs similar events" />
            <p className="mt-1 text-xs font-medium text-emerald-800">Selling much faster: likely priced low, room to raise the markup</p>
            <ul className="divide-y divide-slate-100">
              {ahead.map((e) => (
                <li key={e.id}><Link href={`/dashboard/scorecard/${e.id}`} className={`${row} hover:bg-slate-50 -mx-2 px-2 rounded-lg`} title={`Sold ${e.actual} in the last ${e.days} days; events like it sold ${e.expected.toFixed(1)}.\n${markupDetail(e)}`}>
                  <span className="min-w-0 truncate text-slate-700">{e.name}<span className="text-xs text-slate-400">{markupText(e)}</span></span>
                  <span className="shrink-0 tabular-nums font-semibold text-emerald-700">{times(e.pace)}</span>
                </Link></li>
              ))}
              {!ahead.length && <li className="py-1.5 text-xs text-slate-400">None right now</li>}
            </ul>
            <p className="mt-3 text-xs font-medium text-rose-800">Selling much slower: priced too high, or no demand</p>
            <ul className="divide-y divide-slate-100">
              {behind.map((e) => (
                <li key={e.id}><Link href={`/dashboard/scorecard/${e.id}`} className={`${row} hover:bg-slate-50 -mx-2 px-2 rounded-lg`} title={`Sold ${e.actual} in the last ${e.days} days; events like it sold ${e.expected.toFixed(1)}.\n${markupDetail(e)}`}>
                  <span className="min-w-0 truncate text-slate-700">{e.name}<span className="text-xs text-slate-400">{markupText(e)}</span></span>
                  <span className="shrink-0 tabular-nums font-semibold text-rose-700">{times(e.pace)}</span>
                </Link></li>
              ))}
              {!behind.length && <li className="py-1.5 text-xs text-slate-400">None right now</li>}
            </ul>
          </div>
        )}
      </div>

      {events && outlook && (
        <p className="px-5 sm:px-6 pb-4 text-[11px] text-slate-400">
          {top ? `Checked on its newest week without having seen it: the ${top.events} events it rated highest were forecast ${Math.round(top.forecast)} orders and took ${top.actual}. ` : ''}
          A best markup cannot be read from the data: markups are raised by hand on events already in demand, so higher-markup events sell more, not less. This shows which events to look at, not a price.
        </p>
      )}
      {record && (
        <p className="px-5 sm:px-6 pb-4 text-[11px] text-slate-400">
          Its own record since {day(record.since)}, graded once the outcome was known.
          {orders && (flagged!.orders + record.nla.none.orders
            ? ` Orders: ${flagged!.nlas} of ${flagged!.orders} flagged ended as NLA, against ${record.nla.none.nlas} of ${record.nla.none.orders} not flagged.`
            : ' No scored order has settled yet.')}
          {events && (record.selling.events
            ? ` Week forecasts: ${Math.round(record.selling.forecast)} orders forecast, ${record.selling.actual} came; ${record.selling.likelySold} of ${record.selling.likely} events given a better than even chance sold.`
            : ' The first week forecasts are still running.')}
        </p>
      )}
    </section>
  );
}
