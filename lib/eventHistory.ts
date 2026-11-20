import mongoose from 'mongoose';

/**
 * History the portal used to throw away, kept for analysis:
 *
 *  - event_activity: one row per start, stop, markup change or delete, with
 *    when and why. Writing it must never break the change itself, so failures
 *    are logged and swallowed.
 *  - event_archive: a full copy of an event taken just before it is deleted,
 *    so sales on played events keep their category, venue and dates.
 *
 * Callers have already connected to the database.
 */

export type EventAction = 'start' | 'stop' | 'markup' | 'deleted';
export type EventReason = 'created' | 'manual' | 'event-passed' | 'low-seat' | 'post-event-cleanup';

interface EventRef { _id: unknown; mapping_id?: string | null; Event_ID?: string | null; Event_Name?: string | null }

export async function logEventActivity(
  events: EventRef[],
  action: EventAction,
  reason: EventReason,
  change?: { from?: unknown; to?: unknown },
): Promise<void> {
  if (!events.length) return;
  try {
    const at = new Date();
    await mongoose.connection.db!.collection('event_activity').insertMany(events.map((e) => ({
      eventId: String(e._id),
      mapping_id: e.mapping_id ?? null,
      Event_ID: e.Event_ID ?? null,
      Event_Name: e.Event_Name ?? null,
      action,
      reason,
      ...(change ? { from: change.from ?? null, to: change.to ?? null } : {}),
      at,
    })), { ordered: false });
  } catch (error) {
    console.error(`[event-activity] could not log ${action} for ${events.length} event(s):`, error);
  }
}

/**
 * Copy events into event_archive before they are deleted. Throws on failure so
 * the caller can skip the delete and try again next time rather than lose them.
 */
export async function archiveEvents(docs: Array<Record<string, unknown> & { _id: unknown }>, reason: EventReason): Promise<void> {
  if (!docs.length) return;
  const archivedAt = new Date();
  await mongoose.connection.db!.collection('event_archive').bulkWrite(docs.map((d) => ({
    replaceOne: { filter: { _id: d._id as never }, replacement: { ...d, archivedAt, archiveReason: reason }, upsert: true },
  })), { ordered: false });
}
