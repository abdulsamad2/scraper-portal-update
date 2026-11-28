import type { Period } from '@/lib/scorecard';
import { orderDrivers } from '@/lib/drivers';
import { byFeature, levelLabel, orderSentence, strongest } from '@/lib/driverText';
import { Section, StatStrip, Explain, ForestPlot, num } from './ui';

/** What makes listings sell: orders per listing on sale, each factor measured with the others held equal. */
export default async function SellsTab({ period }: { period: Period }) {
  const r = await orderDrivers(period.from);
  const top = strongest(r.fit.effects, 6, 30, 2);
  const groups = byFeature(r.fit.effects, 25).map((g) => ({
    feature: g.feature, reference: levelLabel(g.feature, g.reference),
    rows: g.rows.map((e) => ({ ...e, label: levelLabel(e.feature, e.level) })),
  }));
  const days = Math.max(1, Math.round((r.to.getTime() - r.from.getTime()) / 86_400_000));

  return (
    <div className="space-y-10">
      <Explain title="How this is measured">
        Every day we record how many listings each event has on sale. Here, each day of each event counts how many orders it
        got for the listings it had, so a big event is not ahead just for having more listings. Each factor is then measured
        with the others held equal. The listing record started recently, so this covers {days} day{days > 1 ? 's' : ''} and
        grows sharper as more days come in.
      </Explain>

      <StatStrip items={[
        { label: 'Event-days measured', value: num(r.n), note: `Since ${r.from.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` },
        { label: 'Orders on them', value: num(r.outcomes) },
        { label: 'Listings on sale, summed over days', value: num(r.listingDays) },
        { label: 'Orders per 1,000 listings a day', value: r.listingDays ? ((r.outcomes / r.listingDays) * 1000).toFixed(2) : '—', note: 'The average sell rate' },
      ]} />

      <Section title="The clearest drivers" intro="Each one on its own, everything else equal.">
        {top.length === 0 ? <p className="text-sm text-slate-500">Not enough listing history yet.</p> : (
          <ul className="space-y-3">
            {top.map((e) => <li key={`${e.feature}-${e.level}`} className="text-[15px] leading-relaxed text-slate-700">{orderSentence(e)}</li>)}
          </ul>
        )}
      </Section>

      <Section title="Every factor" intro="The dot is how fast that group's listings sell compared with the group named on the right of each heading; the line is the range the true figure most likely sits in. Teal sells faster, red slower, hollow grey is no clear difference.">
        <ForestPlot groups={groups} goodWhen="above" max={16} min={0.125} label={(x) => `${num(x.events)} orders`} />
      </Section>
    </div>
  );
}
