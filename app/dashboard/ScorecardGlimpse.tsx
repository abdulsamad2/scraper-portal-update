import Link from 'next/link';
import { Trophy, ArrowUpRight } from 'lucide-react';
import { getScorecardGlimpse } from '@/actions/scorecardActions';

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (n: number) => (n > 0 && n < 1 ? '<1%' : `${Math.round(n)}%`);

/** The Event Scorecard in brief: shares and averages, not money totals. */
export default async function ScorecardGlimpse() {
  const data = await getScorecardGlimpse().catch(() => null);

  return (
    <section aria-label="Event scorecard" className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
      <div className="px-6 py-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center">
            <Trophy className="w-5 h-5 text-indigo-600" aria-hidden />
          </span>
          <div>
            <h3 className="text-lg font-semibold text-slate-800">Event Scorecard</h3>
            <p className="text-sm text-slate-500">How the events we list are selling</p>
          </div>
        </div>
        <Link href="/dashboard/scorecard" className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors">
          Open scorecard <ArrowUpRight className="w-4 h-4" aria-hidden />
        </Link>
      </div>

      {!data ? (
        <p className="px-6 py-8 text-sm text-slate-500">The scorecard could not be loaded. Open it from the button above to try again.</p>
      ) : (
        <div className="p-6 grid lg:grid-cols-3 gap-6">
          <dl className="grid grid-cols-2 gap-3 content-start">
            <Stat label="Selling now" value={num(data.summary.sellingNow)} note={`of ${num(data.summary.events)} events, last ${data.days} days`} tone="text-emerald-700" />
            <Stat label="Never sold" value={num(data.summary.never)} note={`events, ${pct(data.summary.listings ? (data.summary.listingsNeverSold / data.summary.listings) * 100 : 0)} of listings`} tone="text-amber-700" />
            <Stat label="Average sale" value={money(data.summary.avgSale)} note={`about ${data.summary.orders ? (data.summary.seats / data.summary.orders).toFixed(1) : '0'} seats`} />
            <Stat label="Sales that failed" value={`${data.summary.failRate.toFixed(1)}%`} note={`${num(data.summary.failed)} sales`} tone={data.summary.failRate >= 5 ? 'text-rose-700' : undefined} />
          </dl>

          <List title="Top selling events" empty="No sales yet." rows={data.top.map((e) => ({
            id: e.id, name: e.name, note: `${num(e.orders)} sales · ${money(e.revenue / (e.orders || 1))} average`,
            value: pct(data.summary.orders ? (e.orders / data.summary.orders) * 100 : 0), valueNote: 'of sales',
          }))} />

          <List title="Never sold, listed longest" empty="Every event has sold." more="/dashboard/scorecard?view=never&sort=listedLongest" rows={data.neverSold.map((e) => ({
            id: e.id, name: e.name, note: `${num(e.listings)} listings`, value: `${num(e.daysActive ?? 0)}d`, valueNote: 'listed',
          }))} />
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, note, tone }: { label: string; value: string; note: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className={`text-xl font-semibold mt-1 tabular-nums ${tone ?? 'text-slate-900'}`}>{value}</dd>
      <dd className="text-xs text-slate-500">{note}</dd>
    </div>
  );
}

function List({ title, empty, rows, more }: {
  title: string; empty: string; more?: string;
  rows: Array<{ id: string; name: string; note: string; value: string; valueNote: string }>;
}) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500 mt-3">{empty}</p>
      ) : (
        <ol className="mt-2">
          {rows.map((r) => (
            <li key={r.id} className="py-2 border-b border-slate-100 last:border-0">
              <Link href={`/dashboard/scorecard/${r.id}`} className="group flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-slate-800 group-hover:text-indigo-600 truncate">{r.name}</span>
                  <span className="block text-xs text-slate-500">{r.note}</span>
                </span>
                <span className="text-right shrink-0">
                  <span className="block text-sm font-semibold text-slate-900 tabular-nums">{r.value}</span>
                  <span className="block text-[11px] text-slate-400">{r.valueNote}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
      {more && rows.length > 0 && (
        <Link href={more} className="inline-block mt-2 text-xs font-medium text-indigo-600 hover:text-indigo-700">See all</Link>
      )}
    </div>
  );
}
