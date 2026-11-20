import Link from 'next/link';
import { Trophy, ArrowUpRight, ArrowDownRight, ArrowRight, Download, Sparkles, Store } from 'lucide-react';
import { getScorecardGlimpse } from '@/actions/scorecardActions';

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');
const pct = (n: number) => (n > 0 && n < 1 ? '<1%' : `${Math.round(n)}%`);

const HEALTH: Record<string, { label: string; bar: string; dot: string; href?: string }> = {
  selling: { label: 'Selling now', bar: 'bg-emerald-500', dot: 'bg-emerald-500' },
  quiet: { label: 'Sold before', bar: 'bg-amber-400', dot: 'bg-amber-500' },
  never: { label: 'No sale yet', bar: 'bg-orange-300', dot: 'bg-orange-400', href: '/dashboard/scorecard?view=never' },
  dead: { label: 'No orders 14+ days', bar: 'bg-rose-500', dot: 'bg-rose-500', href: '/dashboard/scorecard?view=exclude&sort=listedLongest' },
  new: { label: 'New, too early', bar: 'bg-sky-400', dot: 'bg-sky-500', href: '/dashboard/scorecard?age=new' },
};

/** The Event Scorecard in brief, on the same rules as the full page: this month, active events, live orders. */
export default async function ScorecardGlimpse() {
  const d = await getScorecardGlimpse().catch(() => null);

  return (
    <section aria-label="Event scorecard" className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
      <div className="px-5 sm:px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shadow-sm shadow-indigo-500/30" aria-hidden>
            <Trophy className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-lg font-semibold text-slate-800">Event Scorecard</h3>
            <p className="text-sm text-slate-500 flex items-center gap-2">
              {d?.periodLabel ?? 'This month'}
              {d && (
                <span className={`inline-flex items-center gap-1 text-xs font-medium ${d.live ? 'text-emerald-700' : 'text-amber-700'}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${d.live ? 'bg-emerald-500' : 'bg-amber-500'}`} aria-hidden />
                  {d.live ? 'Live from Automatiq' : 'Stored copy'}
                </span>
              )}
            </p>
          </div>
        </div>
        <Link href="/dashboard/scorecard" className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 transition-colors">
          Open scorecard <ArrowUpRight className="w-4 h-4" aria-hidden />
        </Link>
      </div>

      {!d ? (
        <p className="px-6 py-8 text-sm text-slate-500">The scorecard could not be loaded. Open it from the button above to try again.</p>
      ) : (
        <div className="p-5 sm:p-6 space-y-6">
          {/* Headline numbers */}
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Sales" value={num(d.sales)} change={d.salesChange} note="vs same days last month" />
            <Stat label="Average sale" value={d.sales ? money(d.avgSale) : '—'} note={`${d.seatsPerSale.toFixed(1)} seats per sale`} />
            <Stat label="Fail rate" value={`${d.failRate.toFixed(1)}%`} note={`${num(d.failed)} rejected`} tone={d.failRate >= 5 ? 'text-rose-700' : undefined} />
            <Stat label={`No orders · ${d.excludeDays}+ days`} value={num(d.dead)} note={`to exclude · ${pct(d.deadListingsShare)} of listings`} tone="text-rose-700"
              href="/dashboard/scorecard?view=exclude&sort=listedLongest" />
          </dl>

          {/* Portfolio health */}
          <div>
            <div className="flex h-2.5 rounded-full overflow-hidden bg-slate-100 gap-0.5" role="img"
              aria-label={d.health.map((h) => `${HEALTH[h.key].label} ${h.n}`).join(', ')}>
              {d.health.filter((h) => h.n).map((h) => <span key={h.key} className={HEALTH[h.key].bar} style={{ width: `${(h.n / Math.max(1, d.events)) * 100}%` }} />)}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              {d.health.map((h) => {
                const body = <><span className={`w-2 h-2 rounded-full ${HEALTH[h.key].dot}`} aria-hidden />{HEALTH[h.key].label} <span className="font-semibold text-slate-900 tabular-nums">{num(h.n)}</span></>;
                const href = HEALTH[h.key].href;
                return href
                  ? <Link key={h.key} href={href} className="inline-flex items-center gap-1.5 hover:text-slate-900">{body}</Link>
                  : <span key={h.key} className="inline-flex items-center gap-1.5">{body}</span>;
              })}
            </div>
            {d.newSelling > 0 && (
              <Link href="/dashboard/scorecard?age=new&view=sold" className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 ring-1 ring-emerald-100 rounded-lg px-2.5 py-1.5 hover:bg-emerald-100">
                <Sparkles className="w-3.5 h-3.5" aria-hidden />
                {num(d.newSelling)} of {num(d.newTotal)} events activated in the last {d.newDays} days already selling
              </Link>
            )}
          </div>

          <div className="grid lg:grid-cols-3 gap-6">
            <List title="Top sellers" empty="No sales yet this month." more="/dashboard/scorecard?view=sold" rows={d.top.map((e) => ({
              id: e.id, name: e.name, note: `${e.type} · ${num(e.orders)} sales · ${money(e.avgSale)} avg${e.isNew ? ' · new' : ''}`,
              value: pct(e.share), valueNote: 'of sales',
            }))} />

            <List title="Exclude candidates" empty={`No event has gone ${d.excludeDays} days without an order.`}
              more="/dashboard/scorecard?view=exclude&sort=listedLongest"
              download="/dashboard/scorecard/export?view=exclude&sort=listedLongest"
              rows={d.exclude.map((e) => ({
                id: e.id, name: e.name,
                note: `${e.type} · ${num(e.listings)} listings${!e.stock ? '' : e.stock.trend === 'down' ? ` · stock ${Math.round(e.stock.pct)}%, selling elsewhere` : e.stock.trend === 'flat' ? ' · stock flat, no demand' : ` · stock +${Math.round(e.stock.pct)}%`}`,
                value: `${num(e.daysActive ?? 0)}d`, valueNote: 'no order', tone: 'text-rose-700',
              }))} />

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5"><Store className="w-3.5 h-3.5" aria-hidden />Markets</p>
              {d.markets.length === 0 ? <p className="text-sm text-slate-500 mt-3">No sales yet this month.</p> : (
                <ul className="mt-2 space-y-2.5">
                  {d.markets.map((m) => (
                    <li key={m.key}>
                      <Link href={`/dashboard/scorecard?market=${encodeURIComponent(m.key)}`} className="group block">
                        <span className="flex items-baseline justify-between gap-2 text-sm">
                          <span className="capitalize font-medium text-slate-800 group-hover:text-indigo-600 truncate">{m.key.replace(/_/g, ' ')}</span>
                          <span className="tabular-nums text-slate-900 shrink-0">{num(m.sales)} <span className="text-xs text-slate-400">· {pct(m.share)}</span></span>
                        </span>
                        <span className="mt-1 flex items-center gap-2">
                          <span className="flex-1 h-1.5 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
                            <span className="block h-full rounded-full bg-gradient-to-r from-indigo-500 to-violet-500" style={{ width: `${Math.max(2, m.share)}%` }} />
                          </span>
                          {m.pricePosition != null && m.pricePosition < 40 && (
                            <span className="text-[11px] font-medium text-amber-700" title="Mostly buys our cheapest seats in each event">cheapest seats</span>
                          )}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <Link href="/dashboard/scorecard" className="inline-flex items-center gap-1 mt-3 text-xs font-medium text-indigo-600 hover:text-indigo-700">
                Compare markets <ArrowRight className="w-3.5 h-3.5" aria-hidden />
              </Link>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, note, tone, change, href }: { label: string; value: string; note: string; tone?: string; change?: number | null; href?: string }) {
  const body = (
    <>
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd className="mt-1 flex items-baseline gap-2">
        <span className={`text-xl font-semibold tabular-nums ${tone ?? 'text-slate-900'}`}>{value}</span>
        {change != null && Math.abs(change) >= 1 && (
          <span className={`inline-flex items-center text-[11px] font-medium px-1 rounded ${change > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
            {change > 0 ? <ArrowUpRight className="w-3 h-3" aria-hidden /> : <ArrowDownRight className="w-3 h-3" aria-hidden />}{Math.abs(Math.round(change))}%
          </span>
        )}
      </dd>
      <dd className="text-xs text-slate-500">{note}</dd>
    </>
  );
  const cls = 'rounded-xl border border-slate-200 p-3 block';
  return href ? <Link href={href} className={`${cls} hover:border-rose-300 transition-colors`}>{body}</Link> : <div className={cls}>{body}</div>;
}

function List({ title, empty, rows, more, download }: {
  title: string; empty: string; more?: string; download?: string;
  rows: Array<{ id: string; name: string; note: string; value: string; valueNote: string; tone?: string }>;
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
                  <span className="block text-xs text-slate-500 truncate">{r.note}</span>
                </span>
                <span className="text-right shrink-0">
                  <span className={`block text-sm font-semibold tabular-nums ${r.tone ?? 'text-slate-900'}`}>{r.value}</span>
                  <span className="block text-[11px] text-slate-400">{r.valueNote}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
      {(more || download) && rows.length > 0 && (
        <div className="mt-2 flex items-center justify-between text-xs font-medium">
          {more && <Link href={more} className="text-indigo-600 hover:text-indigo-700">See all</Link>}
          {download && <a href={download} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900"><Download className="w-3.5 h-3.5" aria-hidden />Download list</a>}
        </div>
      )}
    </div>
  );
}
