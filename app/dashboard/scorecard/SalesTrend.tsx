'use client';

import { useState } from 'react';
import type { Bucket } from '@/lib/scorecard';

/**
 * Money made per day, week or month across the chosen period, with the count
 * of failed sales underneath. One series, so no legend: the title names it.
 * Hover or focus a bar for its numbers.
 */
const BAR = '#2a78d6';
const FAIL = '#d03b3b';

const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const short = (n: number) => (n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${Math.round(n)}`);

function niceTop(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export default function SalesTrend({ buckets, stepDays }: { buckets: Bucket[]; stepDays: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1000, H = 220, PADL = 52, PADB = 26, PADT = 10;
  const top = niceTop(Math.max(0, ...buckets.map((b) => b.revenue)));
  const plotW = W - PADL, plotH = H - PADB - PADT;
  const slot = plotW / Math.max(1, buckets.length);
  const barW = Math.max(2, Math.min(36, slot * 0.7));
  const y = (v: number) => PADT + plotH - (v / top) * plotH;
  const fmt = new Intl.DateTimeFormat('en-US', stepDays >= 30 ? { month: 'short', year: '2-digit', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const labelEvery = Math.ceil(buckets.length / 8);
  const failedTotal = buckets.reduce((n, b) => n + b.failed, 0);
  const h = hover != null ? buckets[hover] : null;
  const unit = stepDays === 1 ? 'day' : stepDays === 7 ? 'week' : 'month';

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-56" role="img"
        aria-label={`Money made per ${unit}. Highest ${money(Math.max(0, ...buckets.map((b) => b.revenue)))}.`}
        onMouseLeave={() => setHover(null)}>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={PADL} x2={W} y1={y(top * f)} y2={y(top * f)} stroke="#e7e9ee" strokeWidth={1} />
            <text x={PADL - 8} y={y(top * f) + 4} textAnchor="end" fontSize={11} fill="#6b7280">{short(top * f)}</text>
          </g>
        ))}
        {buckets.map((b, i) => {
          const x = PADL + i * slot + (slot - barW) / 2;
          const bh = Math.max(b.revenue > 0 ? 2 : 0, (b.revenue / top) * plotH);
          return (
            <g key={b.from}>
              {/* Hit area wider than the bar, so a thin bar is still easy to point at */}
              <rect x={PADL + i * slot} y={PADT} width={slot} height={plotH} fill="transparent"
                onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}
                aria-label={`${fmt.format(new Date(b.from))}: ${money(b.revenue)} from ${b.orders} sales${b.failed ? `, ${b.failed} failed` : ''}`} />
              <rect x={x} y={y(0) - bh} width={barW} height={bh} rx={Math.min(4, barW / 2)} fill={BAR}
                opacity={hover == null || hover === i ? 1 : 0.45} pointerEvents="none" />
              {b.failed > 0 && <circle cx={x + barW / 2} cy={y(0) + 7} r={3} fill={FAIL} pointerEvents="none" />}
              {i % labelEvery === 0 && (
                <text x={x + barW / 2} y={H - 4} textAnchor="middle" fontSize={11} fill="#6b7280">{fmt.format(new Date(b.from))}</text>
              )}
            </g>
          );
        })}
        <line x1={PADL} x2={W} y1={y(0)} y2={y(0)} stroke="#9aa1ad" strokeWidth={1} />
      </svg>

      {h && hover != null && (
        <div className="pointer-events-none absolute top-0 z-10 rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs"
          style={{ left: `clamp(0px, calc(${((PADL + hover * slot + slot / 2) / W) * 100}% - 80px), calc(100% - 170px))` }}>
          <p className="font-semibold text-slate-800">
            {fmt.format(new Date(h.from))}{stepDays > 1 && ` – ${fmt.format(new Date(new Date(h.to).getTime() - 86_400_000))}`}
          </p>
          <p className="text-slate-700 mt-0.5"><span className="font-semibold tabular-nums">{money(h.revenue)}</span> from {h.orders} sale{h.orders === 1 ? '' : 's'}</p>
          {h.failed > 0 && <p className="text-red-700">{h.failed} failed sale{h.failed === 1 ? '' : 's'}</p>}
        </div>
      )}

      {failedTotal > 0 && (
        <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
          <span aria-hidden className="w-2 h-2 rounded-full" style={{ background: FAIL }} />
          A red dot under a bar means at least one sale failed that {unit}.
        </p>
      )}
    </div>
  );
}
