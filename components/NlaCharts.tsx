'use client';
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

/** One group of settled orders and how many of them ended as an NLA */
export interface Slice { label: string; orders: number; nlas: number }

// One hue for every mark: these charts show how big a rate is, not which series it belongs to
const MARK = '#3562f0', INK = '#0f172a', MUTED = '#64748b', GRID = '#e2e8f0';
// With one group pointed out, the others step back so the eye lands on it
const WORST = '#e11d48', REST = '#bcd0ff';
const rateOf = (d: Slice) => (d.orders ? (100 * d.nlas) / d.orders : 0);
const pct = (v: number) => `${v.toFixed(v < 10 ? 1 : 0)}%`;
const shape = (data: Slice[]) => data.map((d) => ({ ...d, rate: rateOf(d), text: `${pct(rateOf(d))} · ${d.nlas} of ${d.orders.toLocaleString('en-US')}` }));

function Tip({ active, payload }: { active?: boolean; payload?: Array<{ payload: Slice & { rate: number } }> }) {
  const d = active ? payload?.[0]?.payload : null;
  if (!d) return null;
  return (
    <div className="rounded-lg bg-slate-950 px-3 py-2 text-xs text-white shadow-lg">
      <p className="font-medium">{d.label}</p>
      <p className="mt-0.5 tabular-nums">{pct(d.rate)} ended as NLA</p>
      <p className="text-slate-300 tabular-nums">{d.nlas} of {d.orders.toLocaleString('en-US')} orders</p>
    </div>
  );
}

/** The NLA rate week by week, so it is plain whether it is going up or down */
export function RateByWeek({ data }: { data: Slice[] }) {
  const rows = shape(data);
  return (
    <ResponsiveContainer width="100%" height={190}>
      <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 11, fill: MUTED }} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" minTickGap={24} />
        <YAxis tick={{ fontSize: 11, fill: MUTED }} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${Number(v.toFixed(1))}%`} width={40} tickCount={4} />
        <Tooltip content={<Tip />} cursor={{ stroke: MUTED, strokeDasharray: '3 3' }} />
        <Line type="linear" dataKey="rate" stroke={MARK} strokeWidth={2} dot={{ r: 3, fill: MARK, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5 }} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** The NLA rate of each group as a bar, with the rate and the count written at its end. `mark`: the group to point out, drawn in the warning colour. */
export function RateBars({ data, labelWidth = 104, mark }: { data: Slice[]; labelWidth?: number; mark?: string }) {
  const rows = shape(data), top = Math.max(...rows.map((r) => r.rate), 1);
  return (
    <ResponsiveContainer width="100%" height={rows.length * 30 + 8}>
      <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 132, bottom: 0, left: 0 }} barCategoryGap={8}>
        <XAxis type="number" hide domain={[0, top]} />
        <YAxis type="category" dataKey="label" width={labelWidth} tick={{ fontSize: 12, fill: INK }} tickLine={false} axisLine={false} />
        <Tooltip content={<Tip />} cursor={{ fill: '#f1f5f9' }} />
        <Bar dataKey="rate" fill={MARK} barSize={10} radius={[0, 4, 4, 0]} minPointSize={2} isAnimationActive={false}>
          {rows.map((r) => <Cell key={r.label} fill={mark == null ? MARK : r.label === mark ? WORST : REST} />)}
          <LabelList dataKey="text" position="right" style={{ fontSize: 11, fill: MUTED }} />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
