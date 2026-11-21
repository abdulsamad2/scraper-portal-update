/**
 * Pre-upload re-check for the CSV build.
 *
 * A build reads inventory for a minute or more and the upload replaces our whole
 * book on Sync. A row read early that the scraper then deletes (sold) or
 * re-keys (repriced) would be put back on sale by that upload, until the next
 * one. The scraper bumps Event.inventoryVersion in the same transaction as every
 * row change, so comparing versions before and after the read finds exactly the
 * events that moved; only their rows need checking against the database.
 *
 * Pure functions only — the database reads live in actions/csvActions.tsx.
 */

/** mapping_id -> that event's inventoryVersion (undefined until the scraper has written one). */
export type VersionMap = Map<string, number | undefined>;

/**
 * Events whose rows may have changed since `before` was read.
 *
 * - Version moved, or the event row is gone: changed.
 * - Exported but not in the events collection at all (eVenue, tickets.com, whose
 *   scrapers keep no version): always re-checked.
 * - Version undefined both times: unknown, treated as unchanged — this is the
 *   state before the scraper that writes versions is deployed, and checking
 *   every row of every event each build is too slow to be the default.
 */
export function changedEvents(exported: Iterable<string>, before: VersionMap, after: VersionMap): Set<string> {
  const changed = new Set<string>();
  for (const id of exported) {
    if (!before.has(id)) { changed.add(id); continue; }
    if (!after.has(id) || before.get(id) !== after.get(id)) changed.add(id);
  }
  return changed;
}

/**
 * Keep a record unless its event changed and its database row no longer exists.
 * A repriced row gets a new _id, so a missing _id covers both sold and repriced.
 */
export function dropStaleRows<T extends { event_id: string; doc_id?: string }>(
  records: T[],
  changed: Set<string>,
  liveDocIds: Set<string>,
): { kept: T[]; dropped: number } {
  if (changed.size === 0) return { kept: records, dropped: 0 };
  const kept = records.filter(
    (r) => !changed.has(r.event_id) || (r.doc_id !== undefined && liveDocIds.has(r.doc_id)),
  );
  return { kept, dropped: records.length - kept.length };
}
