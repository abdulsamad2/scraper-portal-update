'use client';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

// One blue for what is measured; a lighter blue for "expected by month end"; grey for the period it is compared with
const MARK = '#3562f0', SOFT = '#bcd0ff', BEFORE = '#cbd5e1', INK = '#0f172a', MUTED = '#64748b', GRID = '#e2e8f0';
const FORMATS = {
  money: (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${Math.round(v / 1e3)}K` : `$${Math.round(v)}`),
  count: (v: number) => Math.round(v).toLocaleString('en-US'),
  percent: (v: number) => `${v.toFixed(v < 10 ? 1 : 0)}%`,
};
export type Format = keyof typeof FORMATS;
const box = 'rounded-lg bg-slate-950 px-3 py-2 text-xs text-white shadow-lg tabular-nums';
const axis = { fontSize: 11, fill: MUTED };

/** Which colour is which, in the text ink: a mark beside each name carries the identity */
const Key = ({ items }: { items: Array<[string, string, boolean?]> }) => (
  <p className="mt-1 mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
    {items.map(([color, name, dashed]) => (
      <span key={name} className="inline-flex items-center gap-1.5"><span aria-hidden className="w-4 h-0 border-t-2" style={{ borderColor: color, borderStyle: dashed ? 'dashed' : 'solid' }} />{name}</span>
    ))}
  </p>
);

/** Orders added up day by day: this month, last month, and where this month ends at today's pace */
export function MonthRace({ data, thisMonth, lastMonth }: { data: Array<{ day: number; now?: number; last?: number; forecast?: number }>; thisMonth: string; lastMonth: string }) {
  const n = (v?: number) => (v == null ? null : Math.round(v).toLocaleString('en-US'));
  return (
    <>
      <Key items={[[MARK, `${thisMonth} so far`], [MARK, 'expected at today\u2019s pace', true], ['#94a3b8', lastMonth]]} />
      <ResponsiveContainer width="100%" height={230}>
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="day" tick={axis} tickLine={false} axisLine={{ stroke: GRID }} ticks={[1, 5, 10, 15, 20, 25, 30]} />
          <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={FORMATS.count} width={44} tickCount={5} />
          <Tooltip cursor={{ stroke: MUTED, strokeDasharray: '3 3' }} content={({ active, payload }) => {
            const d = active ? (payload?.[0]?.payload as (typeof data)[number] | undefined) : null;
            return !d ? null : (
              <div className={box}><p className="font-medium">Day {d.day} of the month</p>
                {d.now != null && <p>{thisMonth}: {n(d.now)} orders</p>}
                {d.now == null && d.forecast != null && <p>{thisMonth}, expected: about {n(d.forecast)}</p>}
                {d.last != null && <p className="text-slate-300">{lastMonth}: {n(d.last)}</p>}
              </div>);
          }} />
          <Line type="linear" dataKey="last" stroke="#94a3b8" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="forecast" stroke={MARK} strokeWidth={2} strokeDasharray="5 4" dot={false} isAnimationActive={false} />
          <Line type="linear" dataKey="now" stroke={MARK} strokeWidth={2.5} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </>
  );
}

/** One number month by month. `more` is what the month in progress would still add at today's pace. */
export function MonthBars({ data, format, height = 150 }: { data: Array<{ label: string; value: number; more?: number; open?: boolean }>; format: Format; height?: number }) {
  const f = FORMATS[format];
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 18, right: 4, bottom: 0, left: 0 }} barCategoryGap="22%">
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: GRID }} />
        <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={f} width={44} tickCount={4} />
        <Tooltip cursor={{ fill: '#f1f5f9' }} content={({ active, payload }) => {
          const d = active ? (payload?.[0]?.payload as { label: string; value: number; more?: number; open?: boolean } | undefined) : null;
          return !d ? null : <div className={box}><p className="font-medium">{d.label}</p><p>{f(d.value)}{d.more || d.open ? ' so far: the month is not over' : ''}</p>{d.more ? <p className="text-slate-300">{f(d.value + d.more)} by month end, at today&rsquo;s pace</p> : null}</div>;
        }} />
        <Bar dataKey="value" stackId="m" fill={MARK} radius={[4, 4, 0, 0]} isAnimationActive={false}>
          {data.map((d) => <Cell key={d.label} fill={d.open ? SOFT : MARK} />)}
          <LabelList dataKey="value" position="top" formatter={(v: unknown) => f(Number(v))} style={{ fontSize: 11, fontWeight: 600, fill: INK }} />
        </Bar>
        <Bar dataKey="more" stackId="m" fill={SOFT} radius={[4, 4, 0, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** One chart, several measures: a button picks which one is drawn, so the page carries one month chart and not one for each number */
export function MonthSwitch({ charts }: { charts: Array<{ title: string; format: Format; data: Array<{ label: string; value: number; more?: number; open?: boolean }> }> }) {
  const [picked, setPicked] = useState(0);
  const chart = charts[picked] ?? charts[0];
  if (!chart) return null;
  return (
    <>
      <div role="group" aria-label="Which number to show" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-slate-100 p-0.5">
        {charts.map((c, i) => (
          <button key={c.title} type="button" onClick={() => setPicked(i)} aria-pressed={i === picked}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${i === picked ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{c.title}</button>
        ))}
      </div>
      <div className="mt-4"><MonthBars data={chart.data} format={chart.format} height={220} /></div>
    </>
  );
}

/** Each group in this period beside the same group in the period before */
export function CompareBars({ data, now, before, labelWidth = 112 }: { data: Array<{ label: string; now: number; before: number }>; now: string; before: string; labelWidth?: number }) {
  return (
    <>
    <Key items={[[MARK, now], [BEFORE, before]]} />
    <ResponsiveContainer width="100%" height={data.length * 38 + 24}>
      <BarChart data={data} layout="vertical" margin={{ top: 0, right: 16, bottom: 0, left: 0 }} barCategoryGap={8} barGap={2}>
        <CartesianGrid stroke={GRID} horizontal={false} />
        <XAxis type="number" tick={axis} tickLine={false} axisLine={false} tickCount={5} allowDecimals={false} />
        <YAxis type="category" dataKey="label" width={labelWidth} tick={{ fontSize: 12, fill: INK }} tickLine={false} axisLine={false} />
        <Tooltip cursor={{ fill: '#f1f5f9' }} content={({ active, payload }) => {
          const d = active ? (payload?.[0]?.payload as { label: string; now: number; before: number } | undefined) : null;
          if (!d) return null;
          const change = d.before ? Math.round(((d.now - d.before) / d.before) * 100) : null;
          return <div className={box}><p className="font-medium">{d.label}</p><p>{now}: {d.now.toLocaleString('en-US')} orders</p><p className="text-slate-300">{before}: {d.before.toLocaleString('en-US')}</p>{change != null && <p className={change >= 0 ? 'text-emerald-300' : 'text-rose-300'}>{change >= 0 ? '+' : '−'}{Math.abs(change)}%</p>}</div>;
        }} />
        <Bar name={now} dataKey="now" fill={MARK} barSize={9} radius={[0, 4, 4, 0]} isAnimationActive={false} />
        <Bar name={before} dataKey="before" fill={BEFORE} barSize={9} radius={[0, 4, 4, 0]} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
    </>
  );
}

/** Day by day: the share of the events on sale that took an order */
export function SellingDays({ data }: { data: Array<{ label: string; listed: number; selling: number }> }) {
  const rows = data.map((d) => ({ ...d, share: d.listed ? (100 * d.selling) / d.listed : 0 }));
  return (
    <ResponsiveContainer width="100%" height={170}>
      <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" minTickGap={28} />
        <YAxis tick={axis} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${Number(v.toFixed(1))}%`} width={40} tickCount={4} />
        <Tooltip cursor={{ stroke: MUTED, strokeDasharray: '3 3' }} content={({ active, payload }) => {
          const d = active ? (payload?.[0]?.payload as (typeof rows)[number] | undefined) : null;
          return !d ? null : <div className={box}><p className="font-medium">{d.label}</p><p>{d.selling.toLocaleString('en-US')} of {d.listed.toLocaleString('en-US')} events took an order</p><p className="text-slate-300">{d.share.toFixed(1)}% selling · {(d.listed - d.selling).toLocaleString('en-US')} not</p></div>;
        }} />
        <Line type="linear" dataKey="share" stroke={MARK} strokeWidth={2} dot={{ r: 3, fill: MARK, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}
