/**
 * ATG Tickets (us.atgtickets.com) support.
 *
 * Scraped by a separate service (~/atg-scraper) that reads its roster straight
 * out of Mongo. There is no API between the two: the portal registers a
 * performance by inserting a row into `atg_events`, and pausing, markup and
 * deletion are all just writes to that row. The scraper delists inventory itself.
 *
 * To list a show's performances the portal drops a request into `atg_lookups`
 * and the running scraper answers it through its proxy pool (lib/atgLookup.ts).
 *
 * As with Telecharge, one event row is ONE PERFORMANCE of a show, and all
 * performances share the show URL. A row is identified by URL + Event_DateTime
 * (venue wall-clock time, stored as UTC like every date in the portal). The
 * scraper matches that to ATG's own calendar.
 *
 * Keep parseAtgUrl identical to the scraper's (lib/atgApi.js) — both sides must
 * store the same canonical URL for the same show.
 */

export const ATG_SOURCE = 'atg';

export const ATG_EVENTS_COLLECTION = process.env.ATG_EVENTS_COLLECTION || 'atg_events';
export const ATG_GROUPS_COLLECTION = process.env.ATG_GROUPS_COLLECTION || 'atg_consecutivegroups';
/** "Which performances are on sale?" requests the scraper answers (atg-scraper/lib/lookups.js). */
export const ATG_LOOKUPS_COLLECTION = process.env.ATG_LOOKUPS_COLLECTION || 'atg_lookups';

/** One upcoming performance, as the scraper reports it. */
export interface AtgPerformanceOption {
  /** Venue wall-clock time labelled UTC — store on the row as-is. */
  Event_DateTime: string;
  performanceId: string;
  /** ATG's label for the slot, e.g. "Weekend", "Evening". */
  description?: string | null;
  soldOut?: boolean;
  /** Already registered in the portal for this show. */
  tracked?: boolean;
}

export interface AtgShowInfo {
  titleSlug: string;
  venueSlug: string;
  url: string;
  title: string | null;
  venue: string | null;
  timeZone: string | null;
}

export type AtgLookupResult =
  | { show: AtgShowInfo; performances: AtgPerformanceOption[] }
  | { error: string };

const SLUG = /^[a-z0-9][a-z0-9-]*$/i;
const PERFORMANCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * An ATG show or ticket page:
 *   https://us.atgtickets.com/events/<title>/<venue>/
 *   https://us.atgtickets.com/events/<title>/<venue>/calendar/
 *   https://us.atgtickets.com/events/<title>/<venue>/tickets/<performanceId>
 * (/shows/ in place of /events/, and any *.atgtickets.com host). A ticket URL
 * also names one performance.
 */
export function parseAtgUrl(url: string): { titleSlug: string; venueSlug: string; performanceId: string | null } | null {
  try {
    const u = new URL(String(url || '').trim());
    if (!/(^|\.)atgtickets\.com$/i.test(u.hostname)) return null;
    const parts = u.pathname.split('/').filter(Boolean);
    if (!['events', 'shows'].includes(parts[0]) || !SLUG.test(parts[1] || '') || !SLUG.test(parts[2] || '')) return null;
    const performanceId = parts[3] === 'tickets' && PERFORMANCE_ID.test(parts[4] || '') ? parts[4].toUpperCase() : null;
    return { titleSlug: parts[1].toLowerCase(), venueSlug: parts[2].toLowerCase(), performanceId };
  } catch {
    return null;
  }
}

export function isAtgUrl(url: string): boolean {
  return parseAtgUrl(url) !== null;
}

/** The one spelling a show's URL is stored under. */
export function canonicalAtgUrl(url: string): string | null {
  const parsed = parseAtgUrl(url);
  return parsed ? `https://us.atgtickets.com/events/${parsed.titleSlug}/${parsed.venueSlug}/` : null;
}

/** True for an event document owned by the ATG scraper. */
export function isAtgEvent(event: { Source?: string; URL?: string } | null): boolean {
  if (!event) return false;
  if (event.Source === ATG_SOURCE) return true;
  return Boolean(event.URL && isAtgUrl(event.URL));
}

/** Why a row is not scraping, in words for the dashboard. */
export const ATG_STATUS_LABELS: Record<string, string> = {
  pending: 'Waiting for first scrape',
  active: 'Scraping',
  unresolved: 'Needs attention',
  not_on_sale: 'Not on sale',
  unsupported: 'No seat map',
  error: 'Failing',
};
