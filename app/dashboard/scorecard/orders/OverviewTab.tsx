import Link from 'next/link';
import type { Period } from '@/lib/scorecard';
import { loadNlaOrders, marketLabel } from '@/lib/nlaData';
import { nlaFacts, oneIn } from '@/lib/orderOriginRules';
import { nlaDrivers, orderDrivers } from '@/lib/drivers';
import { nlaSentence, orderSentence, seatsSummary, strongest } from '@/lib/driverText';
import { Section, StatStrip, money, num, pct, focusRing } from './ui';
import type { OrdersParams } from './page';

/** The answer first: how we did, the clearest causes of NLA and the clearest drivers of sales, in sentences. */
export default async function OverviewTab({ period, market, href }: { period: Period; market: string; href: (p: Partial<OrdersParams>) => string }) {
  const [orders, nla, sells] = await Promise.all([
    loadNlaOrders({ from: period.from, to: period.to, market: market || undefined }),
    nlaDrivers(period.from, period.to, market || undefined),
    orderDrivers(period.from),
  ]);
  const f = nlaFacts(orders);
  const rate = f.settled ? f.nla / f.settled : 0;
  const lost = f.byLead.reduce((a, g) => a + g.nlaRevenue, 0);
  const revenue = f.byLead.reduce((a, g) => a + g.revenue, 0);
  // One finding per factor, so the summary shows the range of causes rather than one factor several times
  const causes = strongest(nla.fit.effects, 5, 30, 1);
  const drivers = strongest(sells.fit.effects, 5, 30, 1);

  return (
    <div className="space-y-10">
      <StatStrip items={[
        { label: 'Finished orders', value: num(f.settled), note: `${period.label}${market ? `, ${marketLabel(market)}` : ''}` },
        { label: 'Not filled (NLA)', value: num(f.nla), tone: f.nla ? 'rose' : 'teal', note: oneIn(rate) ? `About ${oneIn(rate)}` : 'None' },
        { label: 'NLA rate', value: pct(f.nla, f.settled, 2), note: 'Share of finished orders' },
        { label: 'Sales lost to NLA', value: money(lost), note: `${pct(lost, revenue)} of sales, before penalties` },
      ]} />

      {seatsSummary(nla.seats, nla.coveredFrom).headline && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-white px-5 py-4 ring-1 ring-slate-200/80">
          <div className="max-w-4xl">
            <p className="text-sm font-medium text-slate-500">What the seats did before the sale</p>
            <p className="mt-1 text-[15px] leading-relaxed text-slate-800">{seatsSummary(nla.seats, nla.coveredFrom).headline}</p>
          </div>
          <Link href={href({ tab: 'nla' })} className={`text-sm font-medium text-violet-700 hover:underline ${focusRing}`}>See the breakdown</Link>
        </div>
      )}

      <div className="grid gap-10 lg:grid-cols-2">
        <Section
          title="Biggest causes of NLA"
          intro={`Measured over ${num(nla.n)} finished orders and ${num(nla.outcomes)} NLAs, each cause compared like for like: same marketplace, tickets, price, timing and kind of event.`}
          action={<Link href={href({ tab: 'nla' })} className={`text-sm font-medium text-violet-700 hover:underline ${focusRing}`}>Full analysis</Link>}
        >
          <Findings items={causes.map((e) => ({ text: nlaSentence(e), ratio: e.ratio, low: e.low, high: e.high, bad: e.ratio > 1 }))}
            empty={nla.outcomes < 30 ? 'Too few NLAs in this period to tell causes apart. Choose a longer period.' : 'No cause stands out clearly in this period.'} />
        </Section>
        <Section
          title="What makes listings sell"
          intro={`Orders per listing on sale, over ${num(sells.n)} event-days since ${sells.from.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, each factor compared like for like.`}
          action={<Link href={href({ tab: 'sells' })} className={`text-sm font-medium text-violet-700 hover:underline ${focusRing}`}>Full analysis</Link>}
        >
          <Findings items={drivers.map((e) => ({ text: orderSentence(e), ratio: e.ratio, low: e.low, high: e.high, bad: e.ratio < 1 }))}
            empty="Not enough days of listing history yet. This fills in as daily snapshots build up." />
        </Section>
      </div>

      <p className="max-w-3xl text-sm leading-relaxed text-slate-500">
        &ldquo;Like for like&rdquo; means each number is what that one thing changes on its own. For example, Gametime&apos;s buyers
        often buy close to the event, so a plain comparison would mix the two; here the effect of buying late is taken out
        before Gametime is compared with StubHub. The range in brackets is where the true figure most likely sits.
      </p>
    </div>
  );
}

function Findings({ items, empty }: { items: Array<{ text: string; ratio: number; low: number; high: number; bad: boolean }>; empty: string }) {
  if (!items.length) return <p className="text-sm text-slate-500">{empty}</p>;
  return (
    <ol className="space-y-4">
      {items.map((i, k) => (
        <li key={k} className="flex gap-4">
          <span className={`mt-0.5 w-14 shrink-0 text-right text-lg font-semibold tabular-nums ${i.bad ? 'text-rose-600' : 'text-teal-700'}`}>{i.ratio >= 10 ? i.ratio.toFixed(0) : i.ratio.toFixed(1)}×</span>
          <span className="text-[15px] leading-relaxed text-slate-700">
            {i.text} <span className="text-sm text-slate-400">(likely {i.low.toFixed(1)}× to {i.high.toFixed(1)}×)</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
