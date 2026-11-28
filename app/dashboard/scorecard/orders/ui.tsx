import Link from 'next/link';
import type { ReactNode } from 'react';
import { minutesText } from '@/lib/orderOriginRules';

/**
 * The building blocks of the Order analysis page. One quiet system: sections are a heading, a sentence and one
 * white panel; colour carries meaning only (teal filled, rose NLA, amber held or cut, violet for where you are).
 */

export const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
export const pct = (a: number, b: number, digits = 1) => (b ? `${((a / b) * 100).toFixed(digits)}%` : '—');
export const num = (n: number) => n.toLocaleString('en-US');
export const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2';

export function Section({ title, intro, children, action, flush }: { title: string; intro?: ReactNode; children: ReactNode; action?: ReactNode; flush?: boolean }) {
  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <div className="max-w-2xl">
          <h2 className="text-[17px] font-semibold tracking-tight text-slate-900">{title}</h2>
          {intro && <p className="mt-1 text-sm leading-relaxed text-slate-500">{intro}</p>}
        </div>
        {action}
      </div>
      <div className={`rounded-xl bg-white ring-1 ring-slate-200/80 ${flush ? '' : 'p-5'}`}>{children}</div>
    </section>
  );
}

/** Key numbers in one strip, split by dividers, not a row of separate cards. */
export function StatStrip({ items }: { items: Array<{ label: string; value: string; note?: ReactNode; tone?: 'rose' | 'teal' | 'slate' }> }) {
  return (
    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden rounded-xl bg-slate-200/80 ring-1 ring-slate-200/80">
      {items.map((s) => (
        <div key={s.label} className="bg-white px-5 py-4">
          <dt className="text-[13px] text-slate-500">{s.label}</dt>
          <dd className={`mt-1 text-[26px] font-semibold leading-none tracking-tight tabular-nums ${s.tone === 'rose' ? 'text-rose-600' : s.tone === 'teal' ? 'text-teal-700' : 'text-slate-900'}`}>{s.value}</dd>
          {s.note && <dd className="mt-1.5 text-xs leading-snug text-slate-500">{s.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A plain explanation: what a term means, or how to read what follows. */
export function Explain({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="border-l-4 border-violet-300 bg-violet-50/60 px-4 py-3 text-sm leading-relaxed text-slate-700 rounded-r-lg max-w-4xl">
      {title && <p className="font-semibold text-slate-900">{title}</p>}
      <p className={title ? 'mt-0.5' : ''}>{children}</p>
    </div>
  );
}

export interface BarRow { key: string; label: string; orders: number; nla: number }

/**
 * A group per row: how many orders it brought (grey, share of all) and how often they ended NLA, coloured against
 * the average: teal at or under it, amber above, rose at twice or more.
 */
export function NlaBars({ rows, average, showShare = true }: { rows: BarRow[]; average: number; showShare?: boolean }) {
  const total = rows.reduce((a, r) => a + r.orders, 0);
  const maxRate = Math.max(average * 2.5, ...rows.map((r) => (r.orders ? r.nla / r.orders : 0)), 0.0001);
  if (!rows.length) return <p className="text-sm text-slate-400">Nothing here yet.</p>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-slate-400">
          <th scope="col" className="pb-2 font-normal">Group</th>
          <th scope="col" className="pb-2 font-normal sm:w-[34%] text-right sm:text-left">{showShare ? 'Share of orders' : 'Orders'}</th>
          <th scope="col" className="pb-2 font-normal sm:w-[34%] text-right sm:text-left">Ended as NLA</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const rate = r.orders ? r.nla / r.orders : 0;
          const hot = r.nla > 0 && rate >= average * 2;
          const tone = !r.nla || rate <= average ? 'bg-teal-500' : hot ? 'bg-rose-500' : 'bg-amber-400';
          return (
            <tr key={r.key} className="border-t border-slate-100">
              <th scope="row" className="py-2.5 pr-3 text-left font-medium text-slate-800">{r.label}</th>
              <td className="py-2.5 pr-4">
                <div className="flex items-center gap-2">
                  <div className="hidden h-1.5 flex-1 rounded-full bg-slate-100 sm:block"><div className="h-full rounded-full bg-slate-400" style={{ width: `${total ? (r.orders / total) * 100 : 0}%`, minWidth: r.orders ? 3 : 0 }} /></div>
                  <span className="ml-auto w-24 text-right text-xs tabular-nums text-slate-500">{showShare ? `${pct(r.orders, total)}, ` : ''}{num(r.orders)}</span>
                </div>
              </td>
              <td className="py-2.5">
                <div className="flex items-center gap-2" title={`${r.nla} of ${r.orders} orders`}>
                  <div className="hidden h-1.5 flex-1 rounded-full bg-slate-100 sm:block"><div className={`h-full rounded-full ${tone}`} style={{ width: `${(rate / maxRate) * 100}%`, minWidth: r.nla ? 3 : 0 }} /></div>
                  <span className={`ml-auto w-20 text-right text-xs tabular-nums ${hot ? 'font-semibold text-rose-600' : 'text-slate-500'}`}>{pct(r.nla, r.orders)}, {r.nla}</span>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function Tag({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'rose' | 'teal' | 'amber' | 'sky' | 'violet' }) {
  const cls = { slate: 'bg-slate-100 text-slate-700', rose: 'bg-rose-50 text-rose-700 ring-rose-200', teal: 'bg-teal-50 text-teal-800 ring-teal-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200', sky: 'bg-sky-50 text-sky-800 ring-sky-200', violet: 'bg-violet-50 text-violet-800 ring-violet-200' }[tone];
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ring-transparent whitespace-nowrap ${cls}`}>{children}</span>;
}

/** A row of filter choices; the chosen one is filled. */
export function Choices({ label, options, value, href }: { label: string; options: Array<[string, string]>; value: string; href: (v: string) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
      <span className="mr-1 text-xs text-slate-500">{label}</span>
      {options.map(([v, l]) => (
        <Link key={v} href={href(v)} aria-current={value === v ? 'true' : undefined}
          className={`rounded-md px-2.5 py-1 text-xs font-medium ${focusRing} ${value === v ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 ring-1 ring-slate-200 hover:text-slate-900 hover:ring-slate-300'}`}>{l}</Link>
      ))}
    </div>
  );
}

/**
 * One drop's way onto the market, as a track: each stop with its time, each gap with how long it took.
 * Stops that did not happen yet are left off.
 */
export function Journey({ stops }: { stops: Array<{ label: string; at: string; gap?: number | null; tone: 'amber' | 'violet' | 'sky' | 'teal' | 'rose' }> }) {
  const dot = { amber: 'bg-amber-500', violet: 'bg-violet-600', sky: 'bg-sky-500', teal: 'bg-teal-500', rose: 'bg-rose-500' };
  return (
    <>
    <ol className="space-y-1.5 border-l border-slate-200 pl-4 sm:hidden">
      {stops.map((s, i) => (
        <li key={i} className="relative text-sm">
          <span className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${dot[s.tone]}`} aria-hidden />
          <span className="font-medium text-slate-800">{s.label}</span> <span className="text-slate-500">{s.at}</span>
          {i > 0 && s.gap != null && <span className="text-xs text-slate-400"> (after {minutesText(s.gap)})</span>}
        </li>
      ))}
    </ol>
    <ol className="hidden items-start sm:flex">
      {stops.map((s, i) => (
        <li key={i} className="flex items-start">
          {i > 0 && (
            <div className="mt-[5px] flex w-12 sm:w-16 flex-col items-center">
              <div className="h-px w-full bg-slate-300" />
              <span className="mt-1 text-[11px] tabular-nums text-slate-500 whitespace-nowrap">{s.gap != null ? minutesText(s.gap) : ''}</span>
            </div>
          )}
          <div className="flex flex-col items-center text-center">
            <span className={`h-3 w-3 rounded-full ring-4 ring-white ${dot[s.tone]}`} />
            <span className="mt-1 text-xs font-medium text-slate-800 whitespace-nowrap">{s.label}</span>
            <span className="text-[11px] tabular-nums text-slate-500 whitespace-nowrap">{s.at}</span>
          </div>
        </li>
      ))}
    </ol>
    </>
  );
}

/**
 * A forest plot: one row per group, a dot at its effect (× the comparison group) and a line across the range it is
 * likely to be in, on a log scale so 2× and 0.5× sit equally far from the centre line. A clear effect is coloured
 * by whether it is good or bad news; an unclear one is hollow grey.
 */
export function ForestPlot({ groups, goodWhen, max = 8, min = 1 / max, label }: {
  groups: Array<{ feature: string; reference: string; rows: Array<{ level: string; label: string; ratio: number; low: number; high: number; significant: boolean; n: number; events: number }> }>;
  /** 'below': under 1× is good news (NLA); 'above': over 1× is good news (orders) */
  goodWhen: 'below' | 'above';
  max?: number;
  /** The left end of the scale; defaults to 1/max so the scale is even around 1× */
  min?: number;
  label: (r: { n: number; events: number }) => string;
}) {
  const pos = (v: number) => `${((Math.log(Math.min(Math.max(v, min), max)) - Math.log(min)) / (Math.log(max) - Math.log(min))) * 100}%`;
  const ticks = [0.25, 0.5, 1, 2, 4, 8, 16].filter((t) => t >= min && t <= max);
  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <div key={g.feature}>
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900">{g.feature}</h3>
            <p className="text-xs text-slate-500">compared with {g.reference}</p>
          </div>
          <table className="w-full text-sm">
            <thead className="sr-only"><tr><th>Group</th><th>Effect</th><th>Size</th></tr></thead>
            <tbody>
              {g.rows.map((r) => {
                const good = goodWhen === 'below' ? r.ratio < 1 : r.ratio > 1;
                const dot = !r.significant ? 'bg-white ring-2 ring-slate-300' : good ? 'bg-teal-500' : 'bg-rose-500';
                const line = !r.significant ? 'bg-slate-200' : good ? 'bg-teal-300' : 'bg-rose-300';
                return (
                  <tr key={r.level} className="border-t border-slate-100">
                    <th scope="row" className="w-40 py-2 pr-3 text-left font-normal text-slate-700 sm:w-48">{r.label}</th>
                    <td className="py-2">
                      <div className="relative h-5" role="img" aria-label={`${r.ratio.toFixed(2)} times, likely between ${r.low.toFixed(2)} and ${r.high.toFixed(2)}${r.significant ? '' : ', not a clear difference'}`}>
                        <div aria-hidden className="absolute inset-y-0 w-px bg-slate-400" style={{ left: pos(1) }} />
                        <div aria-hidden className={`absolute top-1/2 h-1 -translate-y-1/2 rounded-full ${line}`} style={{ left: pos(r.low), width: `calc(${pos(r.high)} - ${pos(r.low)})` }} />
                        <div aria-hidden className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ${dot}`} style={{ left: pos(r.ratio) }} />
                      </div>
                    </td>
                    <td className="w-28 py-2 pl-3 text-right sm:w-36">
                      <span className={`tabular-nums font-semibold ${!r.significant ? 'text-slate-400' : good ? 'text-teal-700' : 'text-rose-600'}`}>{r.ratio >= 10 ? r.ratio.toFixed(0) : r.ratio.toFixed(1)}×</span>
                      <span className="block text-[11px] text-slate-400">{r.significant ? label(r) : 'no clear difference'}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
      <div aria-hidden className="grid grid-cols-[10rem_1fr_7rem] sm:grid-cols-[12rem_1fr_9rem] text-[11px] text-slate-400">
        <span />
        <div className="relative h-4">{ticks.map((t) => <span key={t} className="absolute -translate-x-1/2 tabular-nums" style={{ left: pos(t) }}>{t < 1 ? `${t}×` : `${t}×`}</span>)}</div>
        <span />
      </div>
    </div>
  );
}
