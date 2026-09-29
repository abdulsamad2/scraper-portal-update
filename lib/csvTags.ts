/**
 * CSV tag rules set on the Export CSV page (stored on SchedulerSettings).
 * They work on top of the tags stored on each listing in the database:
 *   - add:     appended to every exported row
 *   - remove:  stripped from a row's tags (row is still exported)
 *   - exclude: any row whose database tags contain one of these is left out
 *
 * Tags match exactly, on the value as it appears in the CSV tags column
 * (uppercased): excluding RESALE does not touch a row tagged RESALE BROKER.
 *
 * A tag carries one rule at most. If a tag lands in more than one list, the
 * strongest wins: exclude, then add, then remove (removing and adding the same
 * tag would leave it on every row anyway).
 *
 * Pure module — imported by the Export CSV page as well as the server.
 */

export const MAX_CSV_TAGS = 50;
export const MAX_CSV_TAG_LEN = 50;

/** The tags processBatch falls back to when a listing carries no others. */
export const BASE_CSV_TAGS = ['STANDARD', 'RESALE', 'GA_STANDARD', 'GA_RESALE'] as const;

/** Uppercased and trimmed; commas/quotes/newlines stripped so a tag can't split the column. */
export function normalizeTag(value: string): string {
  return value.replace(/[,"\r\n]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, MAX_CSV_TAG_LEN);
}

/** Normalized and de-duplicated, capped at MAX_CSV_TAGS. Non-arrays and non-strings are dropped. */
export function normalizeTagList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const v of value) {
    if (typeof v !== 'string') continue;
    const t = normalizeTag(v);
    if (t) out.add(t);
    if (out.size >= MAX_CSV_TAGS) break;
  }
  return [...out];
}

export interface CsvTagLists {
  csvTagsAdd: string[];
  csvTagsRemove: string[];
  csvTagsExclude: string[];
}

/** Normalizes all three lists and leaves each tag in only the strongest one. */
export function normalizeTagLists(
  settings: { csvTagsAdd?: unknown; csvTagsRemove?: unknown; csvTagsExclude?: unknown } | null | undefined,
): CsvTagLists {
  const csvTagsExclude = normalizeTagList(settings?.csvTagsExclude);
  const csvTagsAdd = normalizeTagList(settings?.csvTagsAdd).filter(t => !csvTagsExclude.includes(t));
  const csvTagsRemove = normalizeTagList(settings?.csvTagsRemove)
    .filter(t => !csvTagsExclude.includes(t) && !csvTagsAdd.includes(t));
  return { csvTagsAdd, csvTagsRemove, csvTagsExclude };
}

export interface CsvTagRules {
  add: string[];
  remove: Set<string>;
  exclude: Set<string>;
}

export function buildCsvTagRules(
  settings: { csvTagsAdd?: unknown; csvTagsRemove?: unknown; csvTagsExclude?: unknown } | null | undefined,
): CsvTagRules {
  const lists = normalizeTagLists(settings);
  return {
    add: lists.csvTagsAdd,
    remove: new Set(lists.csvTagsRemove),
    exclude: new Set(lists.csvTagsExclude),
  };
}

/** The tags column for a row: its database tags minus `remove`, plus `add`. May be empty. */
export function applyCsvTagRules(dbTags: string[], rules: CsvTagRules): string {
  const out = rules.remove.size > 0 ? dbTags.filter(t => !rules.remove.has(t)) : [...dbTags];
  for (const t of rules.add) if (!out.includes(t)) out.push(t);
  return out.join(',');
}

export function hasExcludedTag(dbTags: string[], rules: CsvTagRules): boolean {
  return rules.exclude.size > 0 && dbTags.some(t => rules.exclude.has(t));
}
