'use client';

import { useId, useState } from 'react';

/**
 * One forecast picture: the likely course against the worst case, over the coming hours.
 *
 * Client-side for the hover readout and so clock times show in the viewer's own timezone.
 * Colours are the two validated series hues; the zone under the safe level borrows the
 * reserved "critical" red because it IS a status threshold. Text stays in ink — only marks
 * carry colour.
 */

export interface ChartPoint { min: number; likely: number; worst: number }

const LIKELY = '#2a78d6';
const WORST = '#eb6834';
const LIMIT = '#d03b3b';
const INK = '#101418';
const MUTED = '#5e6a78';
const GRID = '#e6eaf0';

const W = 720, H = 240, L = 40, R = 16, T = 16, B = 10;

function niceTop(v: number) {
  // Three clean, whole-number steps that just clear the data, so the plot is not half empty.
  const pow = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
  const steps = [pow / 10, pow].flatMap((p) => [1, 2, 2.5, 3, 4, 5, 6, 8, 10].map((s) => s * p));
  return (steps.find((s) => Number.isInteger(s) && s * 3 >= v * 1.08) ?? pow * 10) * 3;
}

const ahead = (min: number) =>
  min === 0 ? 'Now' : min < 60 ? `in ${min} min` : `in ${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`;

/** Smooth path that never overshoots the data (monotone cubic), so a flat run stays flat. */
function curve(pts: [number, number][]) {
  if (pts.length < 3) return pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px},${py}`).join(' ');
  const d = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const m = pts.map((_, i) =>
    i === 0 ? d[0] : i === pts.length - 1 ? d[i - 1] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2
  );
  d.forEach((slope, i) => {
    if (slope === 0) { m[i] = 0; m[i + 1] = 0; return; }
    const a = m[i] / slope, b = m[i + 1] / slope, s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * slope; m[i + 1] = t * b * slope; }
  });
  let out = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const h = (pts[i + 1][0] - pts[i][0]) / 3;
    out += ` C${(pts[i][0] + h).toFixed(1)},${(pts[i][1] + m[i] * h).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)},${(pts[i + 1][1] - m[i + 1] * h).toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`;
  }
  return out;
}

export function ForecastChart({
  title, unit, points, horizonMin, at, limit, limitLabel, lowerIsBetter = false,
}: {
  title: string; unit: string; points: ChartPoint[]; horizonMin: number;
  /** When the forecast was made (ISO) — the "Now" on the time axis. */
  at: string;
  limit?: number; limitLabel?: string;
  /** Events that stop updating: the number to watch is the highest, not the lowest. */
  lowerIsBetter?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const uid = useId().replace(/:/g, '');

  const top = niceTop(Math.max(limit ?? 0, ...points.map((p) => Math.max(p.likely, p.worst))));
  const x = (min: number) => L + (min / horizonMin) * (W - L - R);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const path = (key: 'likely' | 'worst') => curve(points.map((p) => [x(p.min), y(p[key])]));
  const closed = (key: 'likely' | 'worst') => `${path(key)} L${x(horizonMin)},${y(0)} L${x(0)},${y(0)} Z`;

  const pick = (key: 'likely' | 'worst') =>
    points.reduce((best, p) => ((lowerIsBetter ? p[key] > best[key] : p[key] < best[key]) ? p : best), points[0]);
  const extreme = pick('likely');
  const extremeWorst = pick('worst');
  const cur = hover == null ? null : points[hover];
  const hours = Array.from({ length: Math.floor(horizonMin / 60) + 1 }, (_, h) => h);
  const clock = (min: number) =>
    new Date(new Date(at).getTime() + min * 60_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  // The shaded series is the one with a shape worth looking at.
  const shade = lowerIsBetter ? 'worst' : 'likely';

  return (
    <figure
      className="mt-6 rounded-2xl p-5"
      style={{ background: 'linear-gradient(180deg, #f8fafd 0%, #ffffff 70%)', boxShadow: `inset 0 0 0 1px ${GRID}` }}
    >
      <figcaption>
        <div className="text-[15px] font-semibold" style={{ color: INK }}>{title}</div>
        <div className="mt-3 flex flex-wrap gap-x-7 gap-y-3">
          <Stat color={LIKELY} label="Now" value={points[0].likely} />
          <Stat
            color={LIKELY}
            label={lowerIsBetter ? 'Most, likely' : 'Lowest, likely'}
            value={extreme.likely}
            note={extreme.min === 0 ? 'now' : ahead(extreme.min)}
          />
          <Stat
            color={WORST} dashed
            label={lowerIsBetter ? 'Most, if workers stop' : 'Lowest, if workers stop'}
            value={extremeWorst.worst}
            note={extremeWorst.min === 0 ? 'now' : ahead(extremeWorst.min)}
          />
        </div>
      </figcaption>

      <div className="relative mt-4">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full block touch-pan-y"
          role="img"
          aria-label={`${title}. Likely ${points[0].likely} now and ${points[points.length - 1].likely} ${ahead(horizonMin)}; ${points[points.length - 1].worst} if every worker stopped now.`}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const min = ((((e.clientX - box.left) / box.width) * W - L) / (W - L - R)) * horizonMin;
            const step = points[1].min - points[0].min;
            setHover(Math.max(0, Math.min(points.length - 1, Math.round(min / step))));
          }}
          onPointerLeave={() => setHover(null)}
        >
          <defs>
            <linearGradient id={`fill-${uid}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={shade === 'likely' ? LIKELY : WORST} stopOpacity={0.26} />
              <stop offset="100%" stopColor={shade === 'likely' ? LIKELY : WORST} stopOpacity={0.02} />
            </linearGradient>
          </defs>

          {[top / 3, (top * 2) / 3, top].map((v) => (
            <line key={v} x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth={1} />
          ))}
          {[0, top / 3, (top * 2) / 3, top].map((v) => (
            <text key={v} x={L - 10} y={y(v) + 4} textAnchor="end" fontSize={12} fill={MUTED}>
              {Math.round(v).toLocaleString()}
            </text>
          ))}
          {hours.slice(1).map((h) => (
            <line key={h} x1={x(h * 60)} x2={x(h * 60)} y1={y(0)} y2={y(0) + 5} stroke="#c9d0da" strokeWidth={1} />
          ))}

          {/* below the safe level is the zone to stay out of */}
          {limit != null && (
            <>
              <rect x={L} y={y(limit)} width={W - L - R} height={y(0) - y(limit)} fill={LIMIT} opacity={0.07} />
              <line x1={L} x2={W - R} y1={y(limit)} y2={y(limit)} stroke={LIMIT} strokeWidth={1.25} />
            </>
          )}

          <path d={closed(shade)} fill={`url(#fill-${uid})`} />
          <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="#c9d0da" strokeWidth={1} />
          <path d={path('worst')} fill="none" stroke={WORST} strokeWidth={2} strokeDasharray="6 5" strokeLinecap="round" />
          <path d={path('likely')} fill="none" stroke={LIKELY} strokeWidth={2.75} strokeLinecap="round" strokeLinejoin="round" />

          {limit != null && (
            <g>
              <rect x={L + 8} y={y(limit) - 23} width={(limitLabel?.length ?? 0) * 6.4 + 16} height={19} rx={9.5} fill="#fff" stroke={LIMIT} strokeOpacity={0.35} />
              <text x={L + 16} y={y(limit) - 10} fontSize={11.5} fontWeight={600} fill={INK}>{limitLabel}</text>
            </g>
          )}

          {/* where we are now */}
          <circle cx={x(0)} cy={y(points[0].likely)} r={9} fill={LIKELY} opacity={0.18} />
          <circle cx={x(0)} cy={y(points[0].likely)} r={4.5} fill={LIKELY} stroke="#fff" strokeWidth={2} />

          {cur && (
            <g pointerEvents="none">
              <line x1={x(cur.min)} x2={x(cur.min)} y1={T} y2={y(0)} stroke={INK} strokeOpacity={0.35} strokeWidth={1} />
              <circle cx={x(cur.min)} cy={y(cur.worst)} r={4.5} fill={WORST} stroke="#fff" strokeWidth={2} />
              <circle cx={x(cur.min)} cy={y(cur.likely)} r={4.5} fill={LIKELY} stroke="#fff" strokeWidth={2} />
            </g>
          )}
        </svg>

        {cur && (
          <div
            className="absolute top-1 pointer-events-none rounded-xl bg-white px-3.5 py-2.5 text-[12px] whitespace-nowrap"
            style={{
              left: `${(x(cur.min) / W) * 100}%`,
              transform: `translateX(${cur.min > horizonMin / 2 ? 'calc(-100% - 12px)' : '12px'})`,
              boxShadow: '0 8px 24px rgba(16,20,24,.14), inset 0 0 0 1px #e3e7ed',
              color: MUTED,
            }}
          >
            <div className="font-semibold" style={{ color: INK }}>
              {ahead(cur.min)}<span className="font-normal" style={{ color: MUTED }}> · {clock(cur.min)}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <span aria-hidden className="w-3.5 rounded-full" style={{ height: 3, background: LIKELY }} />
              <strong className="tabular-nums text-[13px]" style={{ color: INK }}>{cur.likely.toLocaleString()}</strong> {unit}, likely
            </div>
            <div className="mt-0.5 flex items-center gap-2">
              <span aria-hidden className="w-3.5" style={{ borderTop: `2px dashed ${WORST}` }} />
              <strong className="tabular-nums text-[13px]" style={{ color: INK }}>{cur.worst.toLocaleString()}</strong> {unit}, if workers stop
            </div>
          </div>
        )}
      </div>

      <div className="relative h-9 mt-1 text-[12px] tabular-nums" style={{ color: MUTED }}>
        {hours.map((h) => (
          <div
            key={h}
            className="absolute text-center leading-tight whitespace-nowrap"
            style={{
              left: `${(x(h * 60) / W) * 100}%`,
              transform: h === 0 ? 'none' : h === hours.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)',
            }}
          >
            <div className="font-medium" style={{ color: INK }}>{h === 0 ? 'Now' : `+${h}h`}</div>
            <div suppressHydrationWarning>{clock(h * 60)}</div>
          </div>
        ))}
      </div>

      <details className="mt-3 text-[12px]" style={{ color: MUTED }}>
        <summary className="cursor-pointer select-none">Show the numbers</summary>
        <table className="mt-2 tabular-nums">
          <thead>
            <tr>
              <th className="text-left font-medium pr-5">When</th>
              <th className="text-right font-medium pr-5">Likely</th>
              <th className="text-right font-medium">If workers stop</th>
            </tr>
          </thead>
          <tbody>
            {points.filter((p) => p.min % 30 === 0).map((p) => (
              <tr key={p.min}>
                <td className="pr-5">{ahead(p.min)}</td>
                <td className="text-right pr-5">{p.likely.toLocaleString()}</td>
                <td className="text-right">{p.worst.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** A headline number above the plot, keyed to its line by a short stroke of the line's colour. */
function Stat({
  color, dashed, label, value, note,
}: {
  color: string; dashed?: boolean; label: string; value: number; note?: string;
}) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-[12px]" style={{ color: MUTED }}>
        <span
          aria-hidden
          className="w-4 shrink-0 rounded-full"
          style={dashed ? { borderTop: `2px dashed ${color}` } : { height: 3, background: color }}
        />
        {label}
      </div>
      <div className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-[24px] leading-none font-semibold tabular-nums" style={{ color: INK, letterSpacing: '-0.02em' }}>
          {value.toLocaleString()}
        </span>
        {note && <span className="text-[12px]" style={{ color: MUTED }}>{note}</span>}
      </div>
    </div>
  );
}
