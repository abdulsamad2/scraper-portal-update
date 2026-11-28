import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';

/**
 * A permanent copy of every seat drop. The scraper's seat_drops expire after seven days, which threw away the
 * history needed to tell whether an order's seats had dropped, been cut or vanished before it sold. Every ten
 * minutes the drops changed since the last copy are written to seat_drop_history, keyed by the same _id, so a
 * drop that later goes gone is updated rather than duplicated. Read by lib/dropLink.ts.
 */

const HISTORY = 'seat_drop_history';
const EVERY_MS = 10 * 60_000;
const LEASE_ID = 'drop-archive';

export async function archiveDrops(): Promise<{ skipped?: string; copied: number }> {
  await dbConnect();
  const db = mongoose.connection.db!;
  const now = Date.now();
  try {
    await db.collection<{ _id: string; until: Date }>('job_leases').findOneAndUpdate(
      { _id: LEASE_ID, until: { $lt: new Date(now) } }, { $set: { until: new Date(now + EVERY_MS - 30_000) } }, { upsert: true });
  } catch (e: unknown) {
    if ((e as { code?: number })?.code === 11000) return { skipped: 'another process has it', copied: 0 };
    throw e;
  }
  const meta = db.collection<{ _id: string; copiedTo?: Date }>('drop_archive_meta');
  const state = await meta.findOne({ _id: 'state' });
  // A minute of overlap; the first run copies everything still on record
  const since = state?.copiedTo ? new Date(state.copiedTo.getTime() - 60_000) : new Date(0);
  const cursor = db.collection('seat_drops').find({ updatedAt: { $gte: since } }).sort({ updatedAt: 1 }).batchSize(1000);
  const history = db.collection(HISTORY);
  let copied = 0, last = since, batch: Array<Record<string, unknown>> = [];
  const flush = async () => {
    if (!batch.length) return;
    await history.bulkWrite(batch.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })) as never, { ordered: false });
    copied += batch.length; batch = [];
  };
  for await (const d of cursor) {
    batch.push(d);
    if (d.updatedAt && d.updatedAt > last) last = d.updatedAt;
    if (batch.length >= 1000) await flush();
  }
  await flush();
  await meta.updateOne({ _id: 'state' }, { $set: { copiedTo: last } }, { upsert: true });
  if (!state) await history.createIndex({ eventId: 1, detectedAt: -1 }).catch(() => {});
  return { copied };
}

const TIMER_KEY = '__dropArchiveTimer__';
export function startDropArchive() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY] || process.env.DROP_ARCHIVE === '0') return;
  const run = () => {
    archiveDrops()
      .then((r) => { if (r.copied) console.log(`[drop-archive] ${r.copied} drop(s) copied to ${HISTORY}`); })
      .catch((e) => console.error('[drop-archive] failed:', e?.message ?? e));
  };
  setTimeout(run, 90_000);
  g[TIMER_KEY] = setInterval(run, EVERY_MS);
}
