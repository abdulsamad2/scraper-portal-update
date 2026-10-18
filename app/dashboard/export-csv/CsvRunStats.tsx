'use client';

import { useEffect, useState } from 'react';
import moment from 'moment';
import { Gauge, Loader, CheckCircle2, XCircle, AlertTriangle } from 'lucide-react';
import type { CsvRunSummary } from '@/lib/csvRunLock';

const POLL_MS = 15_000;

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

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-slate-50 border border-slate-100 px-4 py-3">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="text-2xl font-bold text-slate-800 tabular-nums mt-0.5">{value}</p>
      {hint && <p className="text-xs text-slate-400 mt-0.5">{hint}</p>}
    </div>
  );
}

/**
 * Average CSV generation time and the run in progress, from the run history
 * kept on SchedulerSettings (lib/csvRunLock.ts). Covers every worker and every
 * way a CSV is built, and survives restarts.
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

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
      <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center gap-3">
        <div className="w-8 h-8 bg-gradient-to-br from-cyan-500 to-blue-600 rounded-lg flex items-center justify-center">
          <Gauge className="w-4 h-4 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-lg font-semibold text-slate-800">CSV Generation Time</h3>
          <p className="text-xs text-slate-500">
            {averages.runs
              ? `Averages over the last ${averages.runs} successful run${averages.runs === 1 ? '' : 's'}`
              : 'No completed runs recorded yet'}
          </p>
        </div>
        {current.running ? (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
            <Loader className="w-3.5 h-3.5 animate-spin" />
            Generating now · {SOURCE_LABELS[current.source || ''] || current.source} · {formatMs(elapsed)}
            {averages.durationMs ? ` / ~${formatMs(averages.durationMs)}` : ''}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-50 text-slate-500 border border-slate-200">
            Idle
          </span>
        )}
      </div>

      <div className="p-6 space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Stat label="Avg generation" value={formatMs(averages.generationMs)} hint="Building the CSV" />
          <Stat label="Avg upload" value={formatMs(averages.uploadMs)} hint="Sending to sync" />
          <Stat label="Avg total" value={formatMs(averages.durationMs)} hint="Start to finish" />
          <Stat
            label="Avg records"
            value={averages.recordCount != null ? averages.recordCount.toLocaleString() : '—'}
            hint="Listings per CSV"
          />
        </div>

        {recent.length > 0 && (
          <div className="overflow-x-auto -mx-6 px-6">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                  <th className="py-2 pr-3">Started</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3 text-right">Generation</th>
                  <th className="py-2 pr-3 text-right">Upload</th>
                  <th className="py-2 pr-3 text-right">Total</th>
                  <th className="py-2 pr-3 text-right">Records</th>
                  <th className="py-2">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recent.map((r) => (
                  <tr key={`${r.startedAt}-${r.source}`} className="text-slate-700">
                    <td className="py-2 pr-3 whitespace-nowrap" title={moment(r.startedAt).format('MMM D, HH:mm:ss')}>
                      {moment(r.startedAt).format('MMM D, HH:mm')}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{SOURCE_LABELS[r.source] || r.source}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{formatMs(r.generationMs)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.uploadMs ? formatMs(r.uploadMs) : '—'}</td>
                    <td className="py-2 pr-3 text-right tabular-nums font-medium">{formatMs(r.durationMs)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{r.recordCount != null ? r.recordCount.toLocaleString() : '—'}</td>
                    <td className="py-2 whitespace-nowrap" title={r.error || ''}>
                      {r.status === 'success' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="w-4 h-4" /> OK</span>
                      ) : r.status === 'empty' ? (
                        <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle className="w-4 h-4" /> Empty</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-700"><XCircle className="w-4 h-4" /> Failed</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
