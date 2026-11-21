import { randomUUID } from 'crypto';
import dbConnect from '@/lib/dbConnect';
import { SchedulerSettings } from '@/models/schedulerModel';

/**
 * ── One CSV generation at a time ──────────────────────────────────────────────
 *
 * The portal runs as several PM2 workers, and each one starts its own scheduler
 * interval, so an in-memory "already running" flag only stops overlap inside one
 * worker. This lock lives on the SchedulerSettings document instead, which every
 * worker shares, and covers every way a CSV gets built: the scheduler, the manual
 * "Generate & upload" and the download.
 *
 * The holder refreshes `heartbeatAt` while it works. A worker that dies mid-run
 * stops refreshing, and after STALE_MS the lock is free for the next run — so a
 * crash costs a few minutes, never a scheduler stuck forever.
 */

const HEARTBEAT_MS = 30_000;
const STALE_MS = 3 * 60_000;
const HISTORY_SIZE = 50;

export type CsvRunSource = 'scheduler' | 'manual-upload' | 'download';

export const CSV_RUN_SOURCE_LABELS: Record<CsvRunSource, string> = {
  scheduler: 'scheduled run',
  'manual-upload': 'manual upload',
  download: 'download',
};

export interface CsvRunStats {
  status: 'success' | 'failed' | 'empty';
  generationMs?: number;
  uploadMs?: number;
  recordCount?: number;
  /** Of recordCount, listings sent with -gotick (kept off GoTickets). */
  goHeldCount?: number;
  error?: string;
}

export interface CsvRunHandle {
  /** Release the lock and record how the run went. Safe to call more than once. */
  finish(stats: CsvRunStats): Promise<void>;
}

export type StartCsvRunResult =
  | { run: CsvRunHandle }
  | { busy: { source: CsvRunSource; startedAt: Date } }
  | { tooSoon: true };

async function settingsId() {
  await dbConnect();
  const doc = (await SchedulerSettings.findOne({}, { _id: 1 }).lean()) || (await SchedulerSettings.create({}));
  return (doc as { _id: unknown })._id;
}

/**
 * Take the lock, or report who holds it.
 *
 * `minGapMs` is for the scheduler: every worker's interval fires once per
 * period, so after one worker's scheduled run the others' ticks in the same
 * period must not start another. They are told `tooSoon` and skip.
 */
export async function startCsvRun(source: CsvRunSource, opts: { minGapMs?: number } = {}): Promise<StartCsvRunResult> {
  const _id = await settingsId();
  const now = new Date();
  const token = randomUUID();

  const free = {
    $or: [
      { 'csvRun.running': { $ne: true } },
      { 'csvRun.heartbeatAt': { $lt: new Date(now.getTime() - STALE_MS) } },
      { 'csvRun.heartbeatAt': null },
    ],
  };
  const conditions: Record<string, unknown>[] = [free];
  if (opts.minGapMs) {
    conditions.push({
      $or: [
        { 'csvRun.lastScheduledStartAt': null },
        { 'csvRun.lastScheduledStartAt': { $lte: new Date(now.getTime() - opts.minGapMs) } },
      ],
    });
  }

  const $set: Record<string, unknown> = {
    'csvRun.running': true,
    'csvRun.token': token,
    'csvRun.source': source,
    'csvRun.startedAt': now,
    'csvRun.heartbeatAt': now,
  };
  if (source === 'scheduler') $set['csvRun.lastScheduledStartAt'] = now;

  const taken = await SchedulerSettings.updateOne({ _id, $and: conditions }, { $set });
  if (!taken.modifiedCount) {
    const current = (await SchedulerSettings.findById(_id, { csvRun: 1 }).lean()) as
      | { csvRun?: { running?: boolean; source?: CsvRunSource; startedAt?: Date; heartbeatAt?: Date } }
      | null;
    const run = current?.csvRun;
    const live = run?.running && run.heartbeatAt && now.getTime() - new Date(run.heartbeatAt).getTime() < STALE_MS;
    if (live) return { busy: { source: run.source || 'scheduler', startedAt: run.startedAt || now } };
    return { tooSoon: true };
  }

  const heartbeat = setInterval(() => {
    SchedulerSettings.updateOne({ _id, 'csvRun.token': token }, { $set: { 'csvRun.heartbeatAt': new Date() } }).catch(
      (error: unknown) => console.error('[csvRunLock] heartbeat failed:', error)
    );
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  let finished = false;
  return {
    run: {
      async finish(stats) {
        if (finished) return;
        finished = true;
        clearInterval(heartbeat);
        const finishedAt = new Date();
        try {
          await SchedulerSettings.updateOne(
            { _id, 'csvRun.token': token },
            {
              $set: { 'csvRun.running': false, 'csvRun.token': null, 'csvRun.heartbeatAt': null },
              $push: {
                csvRunHistory: {
                  $each: [{ source, startedAt: now, finishedAt, durationMs: finishedAt.getTime() - now.getTime(), ...stats }],
                  $slice: -HISTORY_SIZE,
                },
              },
            }
          );
        } catch (error) {
          // The heartbeat has stopped, so the lock frees itself after STALE_MS anyway.
          console.error('[csvRunLock] release failed:', error);
        }
      },
    },
  };
}

/** The message shown when a manual run is refused because another is in progress. */
export function busyMessage(busy: { source: CsvRunSource; startedAt: Date }): string {
  const secs = Math.max(0, Math.round((Date.now() - new Date(busy.startedAt).getTime()) / 1000));
  const ago = secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${secs % 60}s`;
  return `A CSV generation is already running (${CSV_RUN_SOURCE_LABELS[busy.source] || busy.source}, started ${ago} ago). Try again when it finishes.`;
}

export interface CsvRunSummary {
  current: { running: boolean; source: CsvRunSource | null; startedAt: Date | null };
  /** Over the last successful runs that produced a file (up to HISTORY_SIZE). */
  averages: {
    runs: number;
    generationMs: number | null;
    uploadMs: number | null;
    durationMs: number | null;
    recordCount: number | null;
  };
  recent: Array<{
    source: CsvRunSource;
    status: 'success' | 'failed' | 'empty';
    startedAt: Date;
    durationMs: number;
    generationMs?: number;
    uploadMs?: number;
    recordCount?: number;
    goHeldCount?: number;
    error?: string;
  }>;
}

/** What the Export CSV page shows: the run in progress, if any, and the averages. */
export async function getCsvRunSummary(): Promise<CsvRunSummary> {
  await dbConnect();
  const doc = (await SchedulerSettings.findOne({}, { csvRun: 1, csvRunHistory: 1 }).lean()) as {
    csvRun?: { running?: boolean; source?: CsvRunSource; startedAt?: Date; heartbeatAt?: Date };
    csvRunHistory?: CsvRunSummary['recent'];
  } | null;

  const run = doc?.csvRun;
  const running = Boolean(
    run?.running && run.heartbeatAt && Date.now() - new Date(run.heartbeatAt).getTime() < STALE_MS
  );
  const history = doc?.csvRunHistory || [];
  const ok = history.filter((h) => h.status === 'success');
  const avg = (values: Array<number | undefined>) => {
    const nums = values.filter((v): v is number => typeof v === 'number' && v > 0);
    return nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
  };

  return {
    current: { running, source: running ? run?.source || null : null, startedAt: running ? run?.startedAt || null : null },
    averages: {
      runs: ok.length,
      generationMs: avg(ok.map((h) => h.generationMs)),
      uploadMs: avg(ok.map((h) => h.uploadMs)),
      durationMs: avg(ok.map((h) => h.durationMs)),
      recordCount: avg(ok.map((h) => h.recordCount)),
    },
    recent: history.slice(-10).reverse(),
  };
}
