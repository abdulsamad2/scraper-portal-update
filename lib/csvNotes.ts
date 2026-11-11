/**
 * Internal-notes rules set on the Export CSV page (stored on SchedulerSettings).
 *
 * Every listing starts from the default notes — DEFAULT_INTERNAL_NOTES, plus
 * TEAM_INTERNAL_NOTES when the event name contains an MLB or NFL team — and the
 * page's two lists apply on top:
 *   - add:    appended to the internal notes of every exported listing
 *   - remove: stripped from them (e.g. remove "-geek" to turn it off everywhere)
 *
 * The column is a space-separated list of flags, so a note is one token with
 * no spaces. Matching ignores case; a note is written as it was saved.
 *
 * A note carries one rule at most. If one lands in both lists, add wins
 * (removing and adding the same note would leave it on every listing anyway).
 *
 * Pure module — imported by the Export CSV page as well as the server.
 */

export const DEFAULT_INTERNAL_NOTES = ['-tnow', '-tmplus'] as const;
export const TEAM_INTERNAL_NOTES = ['-geek'] as const;

export const MAX_CSV_NOTES = 50;
export const MAX_CSV_NOTE_LEN = 50;

/**
 * Splits typed text into note tokens: on whitespace and commas, with quotes
 * stripped so a note can't break the column. Duplicates (ignoring case) are
 * dropped.
 */
export function parseNotes(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,]+/)) {
    const n = raw.replace(/"/g, '').slice(0, MAX_CSV_NOTE_LEN);
    if (n && !includesNote(out, n)) out.push(n);
  }
  return out;
}

export function includesNote(list: readonly string[], note: string): boolean {
  const key = note.toLowerCase();
  return list.some(n => n.toLowerCase() === key);
}

/** Parsed, de-duplicated and capped at MAX_CSV_NOTES. Non-arrays and non-strings are dropped. */
export function normalizeNoteList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== 'string') continue;
    for (const n of parseNotes(v)) {
      if (!includesNote(out, n)) out.push(n);
      if (out.length >= MAX_CSV_NOTES) return out;
    }
  }
  return out;
}

export interface CsvNoteLists {
  csvNotesAdd: string[];
  csvNotesRemove: string[];
}

/** Normalizes both lists and leaves a note that is in both only in `add`. */
export function normalizeNoteLists(
  settings: { csvNotesAdd?: unknown; csvNotesRemove?: unknown } | null | undefined,
): CsvNoteLists {
  const csvNotesAdd = normalizeNoteList(settings?.csvNotesAdd);
  const csvNotesRemove = normalizeNoteList(settings?.csvNotesRemove).filter(n => !includesNote(csvNotesAdd, n));
  return { csvNotesAdd, csvNotesRemove };
}

export interface CsvNoteRules {
  add: string[];
  remove: Set<string>; // lowercased
}

export function buildCsvNoteRules(
  settings: { csvNotesAdd?: unknown; csvNotesRemove?: unknown } | null | undefined,
): CsvNoteRules {
  const lists = normalizeNoteLists(settings);
  return { add: lists.csvNotesAdd, remove: new Set(lists.csvNotesRemove.map(n => n.toLowerCase())) };
}

/** The default notes for a listing: the base flags, plus the team flags for an MLB/NFL event. */
export function defaultInternalNotes(isTeamEvent: boolean): string[] {
  return isTeamEvent ? [...DEFAULT_INTERNAL_NOTES, ...TEAM_INTERNAL_NOTES] : [...DEFAULT_INTERNAL_NOTES];
}

/** The internal_notes column: the default notes minus `remove`, plus `add`. May be empty. */
export function applyCsvNoteRules(defaults: readonly string[], rules: CsvNoteRules): string {
  const out = rules.remove.size > 0 ? defaults.filter(n => !rules.remove.has(n.toLowerCase())) : [...defaults];
  for (const n of rules.add) if (!includesNote(out, n)) out.push(n);
  return out.join(' ');
}

/** The internal note that keeps a listing off GoTickets. */
export const GO_TICKETS_NOTE = '-go';

/** Keeps one listing off GoTickets. Mutates `row`; does nothing if it already carries the note. */
export function addGoTicketsNote(row: { internal_notes?: string }): void {
  const notes = row.internal_notes || '';
  if (!hasGoTicketsNote(row)) row.internal_notes = notes ? `${notes} ${GO_TICKETS_NOTE}` : GO_TICKETS_NOTE;
}

export function hasGoTicketsNote(row: { internal_notes?: string }): boolean {
  return includesNote((row.internal_notes || '').split(' '), GO_TICKETS_NOTE);
}

/**
 * GoTickets takes at most `cap` listings. Past the cap a listing still goes in
 * the file — every other marketplace keeps it — but carries GO_TICKETS_NOTE.
 * Only listings GoTickets would still get count toward the cap (one already
 * noted -go, e.g. a dominated listing, does not use a spot). The soonest events
 * keep their spots first. Runs after every other filter, so only what actually
 * exports counts. Mutates `rows`; returns how many it noted. A cap of 0 is off.
 */
export function capGoTicketsListings<T extends { event_date: string; internal_notes?: string }>(rows: T[], cap: number): number {
  if (!(cap > 0)) return 0;
  const eligible = rows.filter(r => !hasGoTicketsNote(r));
  if (eligible.length <= cap) return 0;
  // No date sorts last; ties keep their file order (Array.prototype.sort is stable).
  const when = (r: T) => r.event_date || '\uffff';
  const order = [...eligible].sort((a, b) => when(a).localeCompare(when(b)));
  for (const r of order.slice(cap)) addGoTicketsNote(r);
  return eligible.length - cap;
}
