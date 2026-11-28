import Link from 'next/link';
import type { Period } from '@/lib/scorecard';
import { loadNlaOrders, marketLabel } from '@/lib/nlaData';
import { nlaFacts, nlaBreakdown, weeklyNla, minutesText, oneIn, inventoryType } from '@/lib/orderOriginRules';
import { Section, StatStrip, Explain, NlaBars, Tag, ForestPlot, money, num, pct, focusRing } from './ui';
import { nlaDrivers } from '@/lib/drivers';
import { byFeature, levelLabel, nlaSentence, seatsSummary, strongest } from '@/lib/driverText';
import { nlaReasonText } from '../../orders/OriginChip';

/** Orders we could not fill: how many, the trend, what they have in common, and each recent one. */
export default async function NlaTab({ period, market }: { period: Period; market: string }) {
  const [orders, model] = await Promise.all([
    loadNlaOrders({ from: period.from, to: period.to, market: market || undefined }),
    nlaDrivers(period.from, period.to, market || undefined),
  ]);
  const causes = strongest(model.fit.effects, 6, 30, 2);
  const groups = byFeature(model.fit.effects, 25).map((g) => ({
    feature: g.feature, reference: levelLabel(g.feature, g.reference),
    rows: g.rows.map((e) => ({ ...e, label: levelLabel(e.feature, e.level) })),
  }));
  const f = nlaFacts(orders);
  const t = nlaBreakdown(orders);
  const rate = f.settled ? f.nla / f.settled : 0;
  const lost = f.byLead.reduce((a, g) => a + g.nlaRevenue, 0);
  const weeks = weeklyNla(orders);
  const weekMax = Math.max(rate * 2.5, 0.0001, ...weeks.map((w) => (w.orders ? w.nla / w.orders : 0)));
  // The last four full weeks against the four before them (the newest week is still in progress)
  const share = (ws: typeof weeks) => { const o = ws.reduce((a, w) => a + w.orders, 0); return o ? ws.reduce((a, w) => a + w.nla, 0) / o : null; };
  const nowRate = weeks.length >= 9 ? share(weeks.slice(-5, -1)) : null, thenRate = weeks.length >= 9 ? share(weeks.slice(-9, -5)) : null;
  const rejected = orders.filter((o) => o.status === 'rejected').sort((a, b) => new Date(b.order_date!).getTime() - new Date(a.order_date!).getTime());
  const recent = rejected.slice(0, 15);
  // What the seats did before the sale, over the orders drop history covers
  const covered = model.seats.filter((g) => g.orders > 0);
  const seatSum = seatsSummary(model.seats, model.coveredFrom);
  const { headline: seatsHeadline, orders: coveredOrders, nla: coveredNla, active } = seatSum;

  return (
    <div className="space-y-10">
      <Explain title="What NLA means">
        We list seats before we buy them. When an order comes in we buy the seats from Ticketmaster; if they are already gone,
        the order is rejected as no longer available (NLA). Marketplaces charge for this and can suspend sellers who do it often.
      </Explain>

      <StatStrip items={[
        { label: 'Not filled (NLA)', value: num(f.nla), tone: f.nla ? 'rose' : 'teal', note: period.label },
        { label: 'NLA rate', value: pct(f.nla, f.settled, 2), tone: rate >= 0.015 ? 'rose' : undefined, note: oneIn(rate) ? `About ${oneIn(rate)}` : 'None' },
        { label: 'Sales lost', value: money(lost), note: 'Order totals, before penalties' },
        { label: 'Average NLA order', value: f.nla ? money(lost / f.nla) : '—' },
      ]} />

      <Section
        title="What the seats did before the sale"
        intro={<>
          {seatsHeadline && <span className="block text-[15px] font-medium text-slate-800">{seatsHeadline}</span>}
          Drops, price cuts and vanishes recorded on the same event, section and row in the 48 hours before each sale. The
          drop tracker does not catch every change, so &ldquo;no drop seen&rdquo; is not proof nothing changed; each new
          order&apos;s own listing history, which sees every change, takes over as it builds up.
        </>}
      >
        {coveredOrders === 0 ? <p className="text-sm text-slate-500">No orders in this period fall after drop history began. Choose a shorter, recent period.</p> : (
          <div className="grid gap-8 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <NlaBars rows={covered.map((g) => ({ key: g.level, label: g.level, orders: g.orders, nla: g.nla }))} average={coveredOrders ? coveredNla / coveredOrders : 0} />
            <dl className="grid grid-cols-2 self-start gap-px overflow-hidden rounded-lg bg-slate-200/80 ring-1 ring-slate-200/80 text-sm">
              {[
                ['Orders covered', num(coveredOrders)], ['NLA among them', num(coveredNla)],
                ['On seats with recent activity', `${num(active.orders)} (${pct(active.orders, coveredOrders)})`], ['NLA on those', num(active.nla)],
              ].map(([k, v]) => <div key={k} className="bg-white px-4 py-3"><dt className="text-xs text-slate-500">{k}</dt><dd className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">{v}</dd></div>)}
            </dl>
          </div>
        )}
      </Section>

      <div className="grid gap-10 xl:grid-cols-2">
      <Section title="What causes it" intro={`Each cause on its own, everything else equal: measured over ${num(model.n)} finished orders and ${num(model.outcomes)} NLAs.`}>
        {model.outcomes < 30 ? <p className="text-sm text-slate-500">Too few NLAs in this period to tell causes apart. Choose a longer period.</p>
          : causes.length === 0 ? <p className="text-sm text-slate-500">No cause stands out clearly in this period.</p> : (
          <ul className="space-y-3">
            {causes.map((e) => (
              <li key={`${e.feature}-${e.level}`} className="flex gap-3 text-[15px] leading-relaxed text-slate-700">
                <span aria-hidden className={`mt-2 h-2 w-2 shrink-0 rounded-full ${e.ratio > 1 ? 'bg-rose-500' : 'bg-teal-500'}`} />
                <span>{nlaSentence(e)} <span className="text-sm text-slate-400">(likely {e.low.toFixed(1)}× to {e.high.toFixed(1)}×)</span></span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Week by week" intro={<>
        {nowRate != null && thenRate != null && (
          <span className="block text-[15px] font-medium text-slate-800">
            {Math.abs(nowRate - thenRate) < 0.001 ? `Steady: ${(nowRate * 100).toFixed(1)}% over the last four weeks, as in the four before.`
              : `${nowRate < thenRate ? 'Better' : 'Worse'}: ${(nowRate * 100).toFixed(1)}% over the last four weeks, against ${(thenRate * 100).toFixed(1)}% in the four before.`}
          </span>
        )}
        Each week&apos;s share of finished orders that were not filled. The line marks the period average of {pct(f.nla, f.settled)}.
      </>}>
        {weeks.length === 0 ? <p className="text-sm text-slate-400">No finished orders.</p> : (
          <ul className="space-y-2.5">
            {weeks.map((w) => {
              const r = w.orders ? w.nla / w.orders : 0;
              return (
                <li key={w.week} className="grid grid-cols-[7rem_1fr_8.5rem] items-center gap-4 text-sm">
                  <span className="tabular-nums text-slate-600">Week of {new Date(`${w.week}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>
                  <span className="relative h-2.5 rounded-full bg-slate-100">
                    <span className={`absolute inset-y-0 left-0 rounded-full ${w.nla && r >= rate * 1.5 ? 'bg-rose-500' : r > rate ? 'bg-amber-400' : 'bg-teal-500'}`} style={{ width: `${(r / weekMax) * 100}%`, minWidth: w.nla ? 4 : 0 }} />
                    <span aria-hidden className="absolute -inset-y-1 w-px bg-slate-500" style={{ left: `${(rate / weekMax) * 100}%` }} />
                  </span>
                  <span className="text-right tabular-nums text-slate-700">{pct(w.nla, w.orders)} <span className="text-slate-400">{w.nla} of {num(w.orders)}</span></span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      </div>

      <Section title="Every factor, like for like" intro="The dot shows how much more (or less) often a group's orders end as NLA than the comparison group named on the right; the line is the range the true figure most likely sits in. Red is riskier, teal safer, hollow grey is no clear difference.">
        <ForestPlot groups={groups} goodWhen="below" max={8} label={(x) => `${x.events} NLA of ${num(x.n)}`} />
      </Section>

      <Section title="What the listing had done before the sale" intro={t.tracked ? `From the listing history of ${num(t.tracked)} finished orders.` : 'Every new order now records what its listing did before the sale; this fills in as they finish.'}>
        {t.tracked > 0 ? (
          <div className="grid gap-8 lg:grid-cols-2">
            <div><h3 className="mb-2 text-sm font-medium text-slate-700">Kind of listing</h3><NlaBars rows={t.byInventory} average={rate} /></div>
            <div><h3 className="mb-2 text-sm font-medium text-slate-700">Was it still in our listings?</h3><NlaBars rows={t.byPulled} average={rate} /></div>
            <div><h3 className="mb-2 text-sm font-medium text-slate-700">How deep the price cut was</h3><NlaBars rows={t.byCut} average={rate} /></div>
            <div><h3 className="mb-2 text-sm font-medium text-slate-700">Other seats left in the section</h3><NlaBars rows={t.byDepth} average={rate} /></div>
          </div>
        ) : <p className="text-sm text-slate-400">Nothing recorded yet.</p>}
      </Section>

      <Section title="Recent orders we could not fill" intro={`The newest ${recent.length} of ${num(rejected.length)}. Open one to see its whole listing history.`} flush
        action={rejected.length > recent.length ? <Link href="/dashboard/orders?status=rejected" className={`text-sm font-medium text-violet-700 hover:underline ${focusRing}`}>See all {num(rejected.length)} in Orders</Link> : undefined}>
        {recent.length === 0 ? <p className="px-5 py-10 text-center text-sm text-slate-400">No NLA orders in this period.</p> : (
          <ul className="divide-y divide-slate-100">
            {recent.map((o) => {
              const lead = o.occurs_at && o.order_date ? (new Date(o.occurs_at).getTime() - new Date(o.order_date).getTime()) / 60_000 : null;
              const act = model.activity.get(o.order_id);
              const why = [
                act && act.level !== 'No drop seen' && `${act.level}${act.minutesBefore != null ? ` (${minutesText(act.minutesBefore)} before)` : ''}`,
                act?.level === 'No drop seen' && !o.origin && 'No drop seen on these seats',
                o.origin && inventoryType(o.origin).label,
                o.origin?.pulledMin != null && `pulled from our listings ${minutesText(o.origin.pulledMin)} before the sale`,
                o.origin?.depth === 0 && 'no other seats left in the section',
              ].filter(Boolean) as string[];
              return (
                <li key={o.order_id} className="grid items-center gap-3 px-5 py-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_auto]">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900">{o.event_name || 'Event'}</p>
                    <p className="text-sm text-slate-500">{o.venue}; section {o.section}, row {o.row}; {o.quantity} tickets, {money(o.total || 0)}</p>
                  </div>
                  <div className="text-sm text-slate-600">
                    <p>
                      {marketLabel(o.marketplace || '')}, {o.order_date ? new Date(o.order_date).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : ''},
                      {' '}{minutesText(lead)} before the event
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {why.map((w) => <Tag key={w} tone={/pulled|no other/i.test(w) ? 'rose' : /No drop seen/.test(w) ? 'slate' : 'amber'}>{w}</Tag>)}
                      <span className="text-xs text-rose-600">{nlaReasonText(o.reason)}</span>
                    </div>
                  </div>
                  <Link href={`/dashboard/orders/${encodeURIComponent(o.order_id)}`} className={`whitespace-nowrap text-sm font-medium text-violet-700 hover:underline md:justify-self-end ${focusRing}`}>Full history</Link>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}
