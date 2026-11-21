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
/** Keeps a listing off GoTickets: on events matching the GoTickets rule, when switched on (lib/goRule.ts). */
export const GO_NOTE = '-gotick';

/** Whether an internal_notes value carries GO_NOTE (ignoring case). */
export function hasGoNote(notes: string | undefined): boolean {
  return includesNote((notes ?? '').split(' '), GO_NOTE);
}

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
  /** mapping_ids of GoTickets-quiet events, which get GO_NOTE (when the switch is on) */
  goQuiet?: Set<string>;
  /** Each event's own rules (set on its event page), by mapping_id */
  perEvent?: Map<string, CsvNoteRules>;
}

export function buildCsvNoteRules(
  settings: { csvNotesAdd?: unknown; csvNotesRemove?: unknown } | null | undefined,
): CsvNoteRules {
  const lists = normalizeNoteLists(settings);
  return { add: lists.csvNotesAdd, remove: new Set(lists.csvNotesRemove.map(n => n.toLowerCase())) };
}

/** The default notes for a listing: the base flags, plus the team flags for an MLB/NFL event. */
export function defaultInternalNotes(isTeamEvent: boolean, goQuiet = false): string[] {
  const notes: string[] = isTeamEvent ? [...DEFAULT_INTERNAL_NOTES, ...TEAM_INTERNAL_NOTES] : [...DEFAULT_INTERNAL_NOTES];
  return goQuiet ? [...notes, GO_NOTE] : notes;
}

/** The internal_notes column: the default notes minus `remove`, plus `add`. May be empty. */
export function applyCsvNoteRules(defaults: readonly string[], rules: CsvNoteRules): string {
  const out = rules.remove.size > 0 ? defaults.filter(n => !rules.remove.has(n.toLowerCase())) : [...defaults];
  for (const n of rules.add) if (!includesNote(out, n)) out.push(n);
  return out.join(' ');
}

/**
 * One event's internal_notes: the defaults (with -geek / -gotick when they apply),
 * the page's add/remove lists, then the event's own lists on top. So an event
 * can drop a note everyone else gets (remove -gotick: never) or force one (add -gotick: always).
 */
export function eventInternalNotes(isTeamEvent: boolean, goQuiet: boolean, rules: CsvNoteRules, eventRules?: CsvNoteRules): string {
  const global = applyCsvNoteRules(defaultInternalNotes(isTeamEvent, goQuiet), rules);
  return eventRules ? applyCsvNoteRules(global.split(' ').filter(Boolean), eventRules) : global;
}
