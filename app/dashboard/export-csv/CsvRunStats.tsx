'use client';

import { useEffect, useState } from 'react';
import moment from 'moment';
import { Gauge, Loader2, CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';
import type { CsvRunSummary } from '@/lib/csvRunLock';

const POLL_MS = 15_000;
const SHOWN = 5;

const SOURCE_LABELS: Record<string, string> = {
  scheduler: 'Scheduled',
  'manual-upload': 'Manual upload',
  download: 'Download',
};

function formatMs(ms: number | null | undefined): string {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms}ms`;
  const secs = ms / 1000;
  if (secs < 60) return `${secs.toFixed(1)}s`;
  return `${Math.floor(secs / 60)}m ${Math.round(secs % 60)}s`;
}

/**
 * CSV generation time in brief: the run in progress, the averages, and the
 * last few runs as bars. Read from the run history kept on SchedulerSettings
 * (lib/csvRunLock.ts), so it covers every worker and survives restarts.
 */
export default function CsvRunStats() {
  const [summary, setSummary] = useState<CsvRunSummary | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetch('/api/csv-scheduler')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => { if (!cancelled && data?.csvRuns) setSummary(data.csvRuns); })
        .catch(() => {});
    load();
    const poll = setInterval(load, POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { cancelled = true; clearInterval(poll); clearInterval(tick); };
  }, []);

  if (!summary) return null;
  const { current, averages, recent } = summary;
  const elapsed = current.running && current.startedAt ? now - new Date(current.startedAt).getTime() : 0;
  const runs = recent.slice(0, SHOWN);
  const longest = Math.max(1, ...runs.map((r) => r.durationMs ?? 0));

  return (
    <section aria-label="CSV generation time" className="bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5 mr-auto">
          <Gauge className="w-4 h-4 text-slate-400" aria-hidden /> How long each run takes
        </h2>
        {current.running ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-50 text-amber-800 ring-1 ring-amber-200">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />
            {SOURCE_LABELS[current.source || ''] || current.source} · {formatMs(elapsed)}
            {averages.durationMs ? <span className="text-amber-600/70">/ ~{formatMs(averages.durationMs)}</span> : null}
          </span>
        ) : (
          <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-slate-100 text-slate-500">Idle</span>
        )}
      </div>

      {/* Averages, one row */}
      <dl className="mt-3 grid grid-cols-4 gap-2 text-center">
        {[
          ['Building', formatMs(averages.generationMs)],
          ['Sending', formatMs(averages.uploadMs)],
          ['Total', formatMs(averages.durationMs)],
          ['Listings', averages.recordCount != null ? averages.recordCount.toLocaleString() : '—'],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl bg-slate-50 px-2 py-2">
            <dt className="text-[11px] text-slate-500">{label}</dt>
            <dd className="text-sm font-semibold text-slate-900 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-1.5 text-[11px] text-slate-400">
        {averages.runs ? `Average of the last ${averages.runs} successful run${averages.runs === 1 ? '' : 's'}` : 'No completed runs yet'}
      </p>

      {/* Last few runs */}
      {runs.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {runs.map((r) => {
            const ok = r.status === 'success', empty = r.status === 'empty';
            return (
              <li key={`${r.startedAt}-${r.source}`} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 text-xs"
                title={`${moment(r.startedAt).format('MMM D, HH:mm:ss')} · ${SOURCE_LABELS[r.source] || r.source} · build ${formatMs(r.generationMs)}${r.uploadMs ? ` · upload ${formatMs(r.uploadMs)}` : ''}${r.error ? ` · ${r.error}` : ''}`}>
                <span className="text-slate-500 tabular-nums whitespace-nowrap">{moment(r.startedAt).format('HH:mm')}</span>
                <span className="relative h-5 rounded-md bg-slate-100 overflow-hidden">
                  <span className={`absolute inset-y-0 left-0 rounded-md ${ok ? 'bg-indigo-200' : empty ? 'bg-amber-200' : 'bg-rose-200'}`}
                    style={{ width: `${Math.max(4, ((r.durationMs ?? 0) / longest) * 100)}%` }} />
                  <span className="relative px-2 leading-5 text-slate-700 whitespace-nowrap">
                    {SOURCE_LABELS[r.source] || r.source}
                    {r.recordCount != null && <span className="text-slate-400"> · {r.recordCount.toLocaleString()}</span>}
                    {r.recordCount != null && r.goHeldCount != null && (
                      <span className="text-slate-500">
                        {' · '}GoTickets <span className="text-emerald-700 font-medium">{(r.recordCount - r.goHeldCount).toLocaleString()}</span>
                        {' · '}held back <span className="text-violet-700 font-medium">{r.goHeldCount.toLocaleString()}</span>
                      </span>
                    )}
                  </span>
                </span>
                <span className="flex items-center gap-1 tabular-nums font-medium text-slate-800 whitespace-nowrap">
                  {formatMs(r.durationMs)}
                  {ok ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" aria-label="OK" />
                    : empty ? <AlertTriangle className="w-3.5 h-3.5 text-amber-500" aria-label="Empty" />
                      : <XCircle className="w-3.5 h-3.5 text-rose-500" aria-label="Failed" />}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
