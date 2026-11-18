import Link from 'next/link';
import { Trophy, ArrowRight, ArrowUpRight } from 'lucide-react';
import { getScorecardGlimpse } from '@/actions/scorecardActions';


const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');

/** The Event Scorecard in brief: is the inventory earning, and which events carry it. */
export default async function ScorecardGlimpse() {
  const data = await getScorecardGlimpse().catch(() => null);
  const failed = !data;

  return (
    <section aria-label="Event scorecard" className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
      <div className="px-6 py-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-10 h-10 rounded-xl bg-purple-50 flex items-center justify-center">
            <Trophy className="w-5 h-5 text-purple-600" />
          </span>
          <div>
            <h3 className="text-lg font-semibold text-slate-800">Event Scorecard</h3>
            <p className="text-sm text-slate-500">Are the events we list actually selling?</p>
          </div>
        </div>
        <Link href="/dashboard/scorecard" className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-purple-600 text-white hover:bg-purple-700 transition-colors">
          Open scorecard <ArrowUpRight className="w-4 h-4" />
        </Link>
      </div>

      {failed ? (
        <p className="px-6 py-8 text-sm text-slate-500">The scorecard could not be loaded. Open it from the button above to try again.</p>
      ) : (
        <div className="p-6 grid lg:grid-cols-3 gap-6">
          {/* The numbers */}
          <div>
            <dl className="grid grid-cols-2 gap-3">
              <Stat label="Events earning" value={num(data.summary.selling)} note={`out of ${num(data.summary.events)} we list`} tone="text-green-700" />
              <Stat label="Never sold" value={num(data.summary.never)} note={`hold ${share(data.summary.listingsNeverSold, data.summary.listings)}% of our listings`} tone="text-red-700" />
              <Stat label={`Money made, ${data.days} days`} value={money(data.summary.revenueRecent)} note={`from ${num(data.summary.ordersRecent)} sales`} />
              <Stat label="Half of it came from" value={`${num(data.summary.halfRevenueEvents)} events`} note="a few carry the business"  />
            </dl>
            <div className="mt-4">
              <p className="text-xs font-medium text-slate-600">Where our listings are</p>
              <div className="flex h-2.5 rounded-full overflow-hidden mt-2 bg-slate-100" role="img"
                aria-label={`Selling ${share(data.listings.selling, data.summary.listings)}%, gone quiet ${share(data.listings.quiet, data.summary.listings)}%, never sold ${share(data.listings.never, data.summary.listings)}%, new ${share(data.listings.fresh, data.summary.listings)}%`}>
                {([['selling', 'bg-green-500'], ['quiet', 'bg-amber-400'], ['never', 'bg-red-400'], ['fresh', 'bg-slate-300']] as const).map(([k, c]) => (
                  <span key={k} className={`${c} border-r-2 border-white last:border-r-0`} style={{ width: `${(data.listings[k] / (data.summary.listings || 1)) * 100}%` }} />
                ))}
              </div>
              <p className="text-xs text-slate-500 mt-2 flex flex-wrap gap-x-3 gap-y-1">
                <Key c="bg-green-500">Earning {share(data.listings.selling, data.summary.listings)}%</Key>
                <Key c="bg-amber-400">Slowed down {share(data.listings.quiet, data.summary.listings)}%</Key>
                <Key c="bg-red-400">Never sold {share(data.listings.never, data.summary.listings)}%</Key>
                <Key c="bg-slate-300">New {share(data.listings.fresh, data.summary.listings)}%</Key>
              </p>
            </div>
          </div>

          {/* The best events */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Best events, last {data.days} days</p>
            {data.top.length === 0 ? (
              <p className="text-sm text-slate-500 mt-3">No sales in the last {data.days} days.</p>
            ) : (
              <ol className="mt-3 space-y-2.5">
                {data.top.map((e) => (
                  <li key={e.id}>
                    <Link href={`/dashboard/scorecard/${e.id}`} className="group block">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-medium text-slate-800 group-hover:text-purple-700 truncate">{e.name}</span>
                        <span className="text-sm font-semibold text-slate-900 tabular-nums shrink-0">{money(e.revenue)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 mt-1 overflow-hidden" aria-hidden>
                        <div className="h-full rounded-full bg-purple-500" style={{ width: `${(e.revenue / data.top[0].revenue) * 100}%` }} />
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {e.type} · {e.orders} sale{e.orders === 1 ? '' : 's'}
                        {e.daysOut != null && e.daysOut >= 0 && ` · in ${e.daysOut} day${e.daysOut === 1 ? '' : 's'}`}
                      </p>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {/* What stands out */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">What this means</p>
            <ul className="mt-3 space-y-2.5">
              {data.findings.map((f) => (
                <li key={f.text} className="flex gap-2 text-sm leading-relaxed">
                  <ArrowRight className="w-4 h-4 mt-0.5 shrink-0 text-purple-500" aria-hidden />
                  <span><span className="font-medium text-slate-800">{f.text}</span> <span className="text-slate-600">{f.action}</span></span>
                </li>
              ))}
            </ul>
            <Link href="/dashboard/scorecard?status=never&sort=listings" className="inline-flex items-center gap-1 text-sm font-semibold text-purple-700 hover:underline mt-4">
              See the events that never sold <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}

const share = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

function Stat({ label, value, note, tone }: { label: string; value: string; note: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className={`text-xl font-bold mt-1 tabular-nums ${tone ?? 'text-slate-900'}`}>{value}</dd>
      <dd className="text-xs text-slate-500">{note}</dd>
    </div>
  );
}

function Key({ c, children }: { c: string; children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-1.5"><span aria-hidden className={`w-2 h-2 rounded-full ${c}`} />{children}</span>;
}
