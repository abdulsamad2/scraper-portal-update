import mongoose from 'mongoose';
import dbConnect from '@/lib/dbConnect';
import { SeatDrop } from '@/models/seatDropModel';
import { ConsecutiveGroup } from '@/models/seatModel';
import { Event } from '@/models/eventModel';
import { SchedulerSettings } from '@/models/schedulerModel';
import SyncService from '@/lib/syncService';
import { getHoldMs } from '@/lib/drops';
import { RETURN_HOLD_MIN, RETURN_HOLD_CAP_MIN, UNDERCUT_PCT, heldAfterGone, isUndercut } from '@/lib/dropHold';

/**
 * Takes held listings off Sync straight away.
 *
 * The export hold (buildDropQuarantineFilter in actions/csvActions.tsx) leaves a held
 * listing out of the next CSV, and that upload removes it from Sync: up to one export
 * cycle later. When the tracker flags seats that are already on sale (a late price
 * cut, seats that vanished and came back) that wait is when the bad order arrives.
 * This job finds the same held seats every minute and deletes their listings now.
 *
 * It only ever deletes what the next upload would remove anyway, and a listing whose
 * hold ends returns with the following upload. Off when uploads to Sync are off, or
 * with DROP_PURGE=0.
 */

type Row = { mapping_id?: string; section?: string; row?: string; seats?: unknown[]; createdAt?: Date; inventory?: { inventoryId?: number | string; listPrice?: number } };
const keyOf = (mid: string, section: unknown, row: unknown) => `${mid}|${String(section ?? '').trim().toUpperCase()}|${String(row ?? '').trim().toUpperCase()}`;
const seatsOf = (r: Row) => (r.seats ?? []).map((s) => String((s as { number?: unknown })?.number ?? s).trim());

/** Pure: the Sync inventory ids of listing rows that share a seat with a held block. */
export function idsToPurge(rows: Row[], held: Map<string, Set<string>>): string[] {
  const ids = new Set<string>();
  for (const r of rows) {
    const set = held.get(keyOf(String(r.mapping_id ?? ''), r.section, r.row));
    const id = r.inventory?.inventoryId;
    if (set && id != null && id !== '' && id !== 0 && seatsOf(r).some((s) => set.has(s))) ids.add(String(id));
  }
  return [...ids];
}

const LEASE_ID = 'drop-purge';
const EVERY_MS = 60_000;
// An id is asked for once; Sync answers "deleted 0" for one already gone, so a repeat is harmless but pointless
const sent = new Map<string, number>();

export async function purgeHeldListings(): Promise<{ skipped?: string; held: number; deleted: number }> {
  if (process.env.DROP_PURGE === '0') return { skipped: 'switched off', held: 0, deleted: 0 };
  const companyId = process.env.SYNC_COMPANY_ID, token = process.env.SYNC_API_TOKEN;
  if (!companyId || !token) return { skipped: 'sync credentials not set', held: 0, deleted: 0 };
  await dbConnect();
  const settings = await SchedulerSettings.findOne({}, { uploadToSync: 1, isScheduled: 1 }).lean() as { uploadToSync?: boolean; isScheduled?: boolean } | null;
  // With uploads off nothing would put a listing back after its hold, so the portal leaves Sync alone
  if (!settings?.uploadToSync || !settings?.isScheduled) return { skipped: 'automatic uploads are off', held: 0, deleted: 0 };

  const now = Date.now();
  const db = mongoose.connection.db!;
  try {
    await db.collection<{ _id: string; until: Date }>('job_leases').findOneAndUpdate(
      { _id: LEASE_ID, until: { $lt: new Date(now) } }, { $set: { until: new Date(now + EVERY_MS - 5_000) } }, { upsert: true });
  } catch (e: unknown) {
    if ((e as { code?: number })?.code === 11000) return { skipped: 'another process has it', held: 0, deleted: 0 };
    throw e;
  }

  const holdMs = await getHoldMs();
  const held = new Map<string, Set<string>>();
  const add = (mid: string | undefined, section: unknown, row: unknown, seats: string[]) => {
    if (!mid) return;
    const k = keyOf(mid, section, row);
    const set = held.get(k) ?? held.set(k, new Set()).get(k)!;
    for (const s of seats) set.add(String(s).trim());
  };

  // 1. Drops still proving themselves, and seats that went gone recently (the same two rules as the export hold)
  const [young, gone] = await Promise.all([
    SeatDrop.find({ status: 'active', detectedAt: { $gt: new Date(now - holdMs) } }, { eventId: 1, section: 1, row: 1, newSeats: 1, _id: 0 }).lean(),
    RETURN_HOLD_MIN > 0
      ? SeatDrop.find({ status: 'gone', goneAt: { $gte: new Date(now - RETURN_HOLD_CAP_MIN * 60_000) } }, { eventId: 1, section: 1, row: 1, newSeats: 1, goneAt: 1, _id: 0 }).lean()
      : Promise.resolve([]),
  ]) as unknown as Array<Array<{ eventId?: string; section?: string; row?: string; newSeats?: string[]; goneAt?: Date }>>;
  const blocks = new Map<string, { d: (typeof gone)[number]; times: number; last: number }>();
  for (const d of gone) {
    const k = `${d.eventId}|${d.section}|${d.row}|${(d.newSeats ?? []).join(',')}`;
    const b = blocks.get(k) ?? blocks.set(k, { d, times: 0, last: 0 }).get(k)!;
    b.times++; b.last = Math.max(b.last, d.goneAt ? new Date(d.goneAt).getTime() : 0);
  }
  const dropsHeld = [...young, ...[...blocks.values()].filter((b) => heldAfterGone(b.times, b.last, now)).map((b) => b.d)];
  const eventIds = [...new Set(dropsHeld.map((d) => d.eventId).filter(Boolean) as string[])];
  const evs = eventIds.length
    ? await Event.find({ Event_ID: { $in: eventIds }, Skip_Scraping: false }, { Event_ID: 1, mapping_id: 1, _id: 0 }).lean() as unknown as Array<{ Event_ID: string; mapping_id: string }>
    : [];
  const midOf = new Map(evs.map((e) => [e.Event_ID, String(e.mapping_id)]));
  for (const d of dropsHeld) add(d.eventId ? midOf.get(d.eventId) : undefined, d.section, d.row, d.newSeats ?? []);

  // 2. New prices far under everything settled in their section
  const fields = { mapping_id: 1, section: 1, row: 1, seats: 1, createdAt: 1, 'inventory.inventoryId': 1, 'inventory.listPrice': 1, _id: 0 };
  if (UNDERCUT_PCT > 0) {
    const fresh = await ConsecutiveGroup.find({ createdAt: { $gte: new Date(now - holdMs) } }, fields).lean() as unknown as Row[];
    if (fresh.length) {
      const settled = await ConsecutiveGroup.aggregate([
        { $match: { mapping_id: { $in: [...new Set(fresh.map((y) => y.mapping_id))] }, createdAt: { $lt: new Date(now - holdMs) } } },
        { $group: { _id: { m: '$mapping_id', s: '$section' }, min: { $min: '$inventory.listPrice' } } },
      ]).allowDiskUse(true) as Array<{ _id: { m: string; s: string }; min: number }>;
      const settledMin = new Map(settled.map((x) => [`${x._id.m}|${x._id.s}`, x.min]));
      for (const y of fresh) if (isUndercut(y.inventory?.listPrice, settledMin.get(`${y.mapping_id}|${y.section}`))) add(String(y.mapping_id ?? ''), y.section, y.row, seatsOf(y));
    }
  }
  if (held.size === 0) return { held: 0, deleted: 0 };

  // The listings on those rows right now, whatever their age: an older listing for held seats is the one on sale
  const mids = [...new Set([...held.keys()].map((k) => k.split('|')[0]))];
  const rows = await ConsecutiveGroup.find({ mapping_id: { $in: mids } }, fields).lean() as unknown as Row[];
  for (const [id, at] of sent) if (now - at > RETURN_HOLD_CAP_MIN * 60_000) sent.delete(id);
  const ids = idsToPurge(rows, held).filter((id) => !sent.has(id));
  if (ids.length === 0) return { held: held.size, deleted: 0 };

  const sync = new SyncService(companyId, token);
  let deleted = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const batch = ids.slice(i, i + 500);
    const res = await sync.deleteInventoryBatch(batch) as { deleted?: number };
    deleted += res?.deleted ?? 0;
    for (const id of batch) sent.set(id, now);
  }
  return { held: held.size, deleted };
}

const TIMER_KEY = '__dropPurgeTimer__';

/** Every minute on this server process; the first run a little after boot. */
export function startDropPurge() {
  const g = globalThis as Record<string, unknown>;
  if (g[TIMER_KEY]) return;
  const run = () => {
    purgeHeldListings()
      .then((r) => { if (!r.skipped && r.deleted) console.log(`[drop-purge] ${r.held} held section/row group(s): ${r.deleted} listing(s) taken off Sync`); })
      .catch((e) => console.error('[drop-purge] failed:', e?.message ?? e));
  };
  setTimeout(run, 3 * 60_000);
  g[TIMER_KEY] = setInterval(run, EVERY_MS);
}
