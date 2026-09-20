/**
 * tickets.com (www.tickets.com resale marketplace) support.
 *
 * Scraped by a separate service (~/ticketscom-scraper) that reads its roster
 * straight out of Mongo, the same way as the Telecharge and ATG scrapers. There
 * is no API between the two: the portal registers an event by inserting a row
 * into `tc_events`, and pausing, markup and deletion are all just writes to that
 * row. The scraper delists inventory itself.
 *
 * To check a URL the portal drops a request into `tc_lookups` and the running
 * scraper answers it through its proxy pool (lib/ticketscomLookup.ts).
 *
 * One row is one tickets.com event (every date has its own code), identified by
 * its URL. Event_DateTime is venue wall-clock time stored as UTC, like every date
 * in the portal.
 *
 * Keep parseTicketscomUrl identical to the scraper's (lib/ticketscomApi.js) —
 * both sides must store the same canonical URL for the same event.
 */

export const TICKETSCOM_SOURCE = 'ticketscom';

export const TICKETSCOM_EVENTS_COLLECTION = process.env.TC_EVENTS_COLLECTION || 'tc_events';
export const TICKETSCOM_GROUPS_COLLECTION = process.env.TC_GROUPS_COLLECTION || 'tc_consecutivegroups';
/** "Is this a real event?" requests the scraper answers (ticketscom-scraper/lib/lookups.js). */
export const TICKETSCOM_LOOKUPS_COLLECTION = process.env.TC_LOOKUPS_COLLECTION || 'tc_lookups';

/** One event, as the scraper reports it. */
export interface TicketscomEventInfo {
  eventCode: string;
  eventId: number | null;
  url: string;
  title: string | null;
  venue: string | null;
  city: string | null;
  state: string | null;
  /** Venue wall-clock time labelled UTC — store on the row as-is. */
  Event_DateTime: string | null;
  listings: number;
  /** Already registered in the portal. */
  tracked?: boolean;
}

export type TicketscomLookupResult = { event: TicketscomEventInfo } | { error: string };

const CODE = /^[A-Za-z0-9]{4,12}$/;

/**
 * A tickets.com event page, e.g. https://www.tickets.com/events/64A384
 * (a ?quantity= filter is fine). Only tickets.com itself: us.atgtickets.com also
 * ends in "tickets.com" and belongs to the ATG scraper.
 */
export function parseTicketscomUrl(url: string): { eventCode: string } | null {
  try {
    const u = new URL(String(url || '').trim());
    if (!/(^|\.)tickets\.com$/i.test(u.hostname)) return null;
    const parts = u.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'events' || !CODE.test(parts[1] || '')) return null;
    return { eventCode: parts[1].toUpperCase() };
  } catch {
    return null;
  }
}

export function isTicketscomUrl(url: string): boolean {
  return parseTicketscomUrl(url) !== null;
}

/** The one spelling an event's URL is stored under. */
export function canonicalTicketscomUrl(url: string): string | null {
  const parsed = parseTicketscomUrl(url);
  return parsed ? `https://www.tickets.com/events/${parsed.eventCode}` : null;
}

/** True for an event document owned by the tickets.com scraper. */
export function isTicketscomEvent(event: { Source?: string; source?: string; URL?: string } | null): boolean {
  if (!event) return false;
  if (event.Source === TICKETSCOM_SOURCE || event.source === TICKETSCOM_SOURCE) return true;
  return Boolean(event.URL && isTicketscomUrl(event.URL));
}

/** Why a row is not scraping, in words for the dashboard. */
export const TICKETSCOM_STATUS_LABELS: Record<string, string> = {
  pending: 'Waiting for first scrape',
  active: 'Scraping',
  unresolved: 'Needs attention',
  not_on_sale: 'Not on sale',
  error: 'Failing',
};
