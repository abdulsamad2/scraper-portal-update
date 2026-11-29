/**
 * Venue-wide exclusions: a section, or some rows of it, kept off sale at every event at a venue, or only at the
 * events of one category (and sub category) or whose name contains some text. Applied in the CSV build next to the per-event rules
 * (actions/csvActions buildExclusionFilter). Pure, so the matching is tested without a database.
 */
import { categoryOf, asCategory } from './eventCategories.ts';

export interface VenueExclusion {
  venue: string;
  /** Only events in this main category (lib/eventCategories); empty means every category. */
  category?: string | null;
  /** Only events in this sub category, within the category; empty means all of them. */
  subCategory?: string | null;
  /** Only events whose name contains this text, any case; empty means every name. */
  nameContains?: string | null;
  section: string;
  excludeEntireSection: boolean;
  excludedRows: string[];
  isActive?: boolean;
}

export interface EventForRules {
  Venue?: string | null; Event_Name?: string | null;
  category?: string | null; subCategory?: string | null; eventType?: string | null;
  discovery?: { segment?: string | null; genre?: string | null; subGenre?: string | null } | null;
}

/** Names compared the way people type them: case, spacing and surrounding blanks ignored. */
export const norm = (s: unknown) => String(s ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
/** A venue by its name alone: events store both "Madison Square Garden" and "Madison Square Garden, New York, NY". */
export const venueKey = (s: unknown) => norm(String(s ?? '').split(',')[0]);

/** The rules that apply to one event. */
export function rulesForEvent<T extends VenueExclusion>(event: EventForRules, rules: T[]): T[] {
  const venue = venueKey(event.Venue);
  if (!venue) return [];
  const name = norm(event.Event_Name);
  const c = categoryOf(event);
  return rules.filter((r) =>
    r.isActive !== false
    && venueKey(r.venue) === venue
    && (!r.category || asCategory(r.category) === c.category)
    && (!norm(r.subCategory) || norm(r.subCategory) === norm(c.subCategory))
    && (!norm(r.nameContains) || name.includes(norm(r.nameContains))));
}

/** True when one of the rules keeps this section and row off sale. */
export function isExcluded(section: unknown, row: unknown, rules: VenueExclusion[]): boolean {
  const s = norm(section), r = norm(row);
  for (const rule of rules) {
    if (norm(rule.section) !== s) continue;
    if (rule.excludeEntireSection) return true;
    if (rule.excludedRows.some((x) => norm(x) === r)) return true;
  }
  return false;
}

/** Rows typed as "A, B, 1-3" become A, B, 1, 2, 3. Number ranges only; at most 200 rows. */
export function parseRows(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,\s]+/).map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)-(\d+)$/.exec(part);
    if (m) {
      const [a, b] = [Number(m[1]), Number(m[2])].sort((x, y) => x - y);
      for (let i = a; i <= b && out.length < 200; i++) out.push(String(i));
    } else out.push(part.toUpperCase());
  }
  return [...new Set(out)].slice(0, 200);
}
