import mongoose from 'mongoose';
import { cached } from '@/lib/serverCache';

/**
 * Active and archived events by mapping_id, with only the fields the analyses use. An archived event is a full
 * copy (about 32 KB each), so reading whole documents moved megabytes per page view; this reads four fields and
 * keeps the result for ten minutes. Server only.
 */

export type EventInfo = { mapping_id: string; Event_ID?: string; eventType?: string; Event_DateTime?: Date; category?: string; subCategory?: string };

export function eventIndex(): Promise<Map<string, EventInfo>> {
  return cached('event-index', 10 * 60_000, async () => {
    const db = mongoose.connection.db!;
    const [live, archived] = await Promise.all([
      db.collection('events').find({}, { projection: { _id: 0, mapping_id: 1, Event_ID: 1, eventType: 1, Event_DateTime: 1, category: 1, subCategory: 1 } }).toArray(),
      db.collection('event_archive').find({}, { projection: { _id: 0, mapping_id: 1, Event_ID: 1, eventType: 1, Event_DateTime: 1, 'event.mapping_id': 1, 'event.Event_ID': 1, 'event.eventType': 1, 'event.Event_DateTime': 1, category: 1, subCategory: 1, 'event.category': 1, 'event.subCategory': 1 } }).toArray(),
    ]);
    const out = new Map<string, EventInfo>();
    for (const a of archived) { const e = (a.event ?? a) as EventInfo; if (e.mapping_id) out.set(String(e.mapping_id), e); }
    for (const e of live) if (e.mapping_id) out.set(String(e.mapping_id), e as unknown as EventInfo);
    return out;
  });
}

/** A time rounded down to five minutes, so a cache key for "the last 30 days" holds still between page views. */
export const keyTime = (t: number) => (Number.isFinite(t) ? Math.floor(t / 300_000) : String(t));
