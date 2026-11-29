/**
 * Event type and sub category, in Ticketmaster's own words.
 *
 * The event type is Ticketmaster's segment (Sports, Music, Arts & Theatre, Film, Miscellaneous). The sub category
 * is its genre (Rock, Comedy, Ice Shows), or for the big sports leagues the league itself (NBA, NFL), which
 * Ticketmaster gives as the sub-genre. Nothing here invents a catch-all: an event Ticketmaster cannot place has no
 * type until a person sets one. Pure: no I/O.
 */

export const CATEGORIES = ['Sports', 'Music', 'Arts & Theatre', 'Film', 'Miscellaneous'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Where a stored event type came from. A guess is replaced when Ticketmaster answers; a person's pick never is. */
export const SOURCES = ['ticketmaster', 'manual', 'guess'] as const;
export type CategorySource = (typeof SOURCES)[number];

/** Ticketmaster's usual genres under each segment, to fill the picker. Any text is allowed. */
export const SUB_CATEGORIES: Record<Category, string[]> = {
  Sports: ['NFL', 'NBA', 'MLB', 'NHL', 'WNBA', 'MLS', 'College Football', 'College Basketball', 'Basketball', 'Football', 'Hockey', 'Baseball', 'Soccer', 'Tennis', 'Golf', 'Wrestling', 'Boxing', 'Mixed Martial Arts', 'Motorsports/Racing', 'Rodeo', 'Lacrosse', 'Volleyball'],
  Music: ['Rock', 'Pop', 'Hip-Hop/Rap', 'Country', 'R&B', 'Latin', 'Alternative', 'Dance/Electronic', 'Metal', 'Jazz', 'Classical', 'Folk', 'Blues', 'Reggae', 'Religious', 'World', 'Holiday', "Children's Music"],
  'Arts & Theatre': ['Theatre', 'Comedy', 'Classical', 'Dance', 'Opera', 'Magic & Illusion', "Children's Theatre", 'Cultural', 'Variety', 'Spectacular', 'Fine Art', 'Performance Art'],
  Film: ['Miscellaneous'],
  Miscellaneous: ['Ice Shows', 'Family', 'Fairs & Festivals', 'Lecture/Seminar', 'Holiday', 'Hobby/Special Interest Expos', 'Community/Civic', 'Casino/Gaming'],
};

export interface EventCategory { category: Category | null; subCategory: string | null }

export function isCategory(v: unknown): v is Category {
  return typeof v === 'string' && (CATEGORIES as readonly string[]).includes(v);
}

// Names this portal used before it took Ticketmaster's: read as the segment they stood for
const LEGACY: Record<string, Category> = { Concerts: 'Music', Family: 'Miscellaneous', Other: 'Miscellaneous' };
/** A stored or typed event type as one of Ticketmaster's segments, or null. */
export function asCategory(v: unknown): Category | null {
  if (isCategory(v)) return v;
  if (typeof v !== 'string') return null;
  const hit = CATEGORIES.find((c) => c.toLowerCase() === v.trim().toLowerCase());
  return hit ?? LEGACY[v] ?? null;
}

const LEAGUES = new Set(['NFL', 'NBA', 'MLB', 'NHL', 'WNBA', 'MLS']);
const real = (s?: string | null) => (s && s.trim() && !/^undefined$/i.test(s.trim()) ? s.trim() : null);

/**
 * Ticketmaster's segment / genre / sub-genre as our event type and sub category. The segment is kept as it is;
 * one Ticketmaster does not name ("Undefined") gives no type at all. Sports use the league when Ticketmaster
 * gives one as the sub-genre, since "Basketball" alone would lump the NBA with college games.
 */
export function fromTicketmaster(c: { segment?: string | null; genre?: string | null; subGenre?: string | null }): EventCategory {
  const category = asCategory(real(c.segment));
  if (!category) return { category: null, subCategory: null };
  const genre = real(c.genre), sub = real(c.subGenre);
  if (category === 'Sports') {
    if (sub && LEAGUES.has(sub.toUpperCase())) return { category, subCategory: sub.toUpperCase() };
    if (sub && /college|ncaa/i.test(sub) && genre && /^(football|basketball)$/i.test(genre)) return { category, subCategory: `College ${genre[0].toUpperCase()}${genre.slice(1).toLowerCase()}` };
  }
  return { category, subCategory: genre };
}

// The older league-style eventType, as the Ticketmaster classification those events have
const FROM_TYPE: Record<string, EventCategory> = {
  NFL: { category: 'Sports', subCategory: 'NFL' }, NBA: { category: 'Sports', subCategory: 'NBA' },
  MLB: { category: 'Sports', subCategory: 'MLB' }, NHL: { category: 'Sports', subCategory: 'NHL' },
  WNBA: { category: 'Sports', subCategory: 'WNBA' }, MLS: { category: 'Sports', subCategory: 'MLS' },
  'College Football': { category: 'Sports', subCategory: 'College Football' }, Tennis: { category: 'Sports', subCategory: 'Tennis' },
  WWE: { category: 'Sports', subCategory: 'Wrestling' }, 'Monster Jam': { category: 'Sports', subCategory: 'Motorsports/Racing' },
  Disney: { category: 'Miscellaneous', subCategory: 'Ice Shows' },
};

/** A guess from the older eventType, for an event Ticketmaster has not been asked about yet. "Other" says nothing. */
export function fromEventType(type?: string | null): EventCategory {
  return FROM_TYPE[type ?? ''] ?? { category: null, subCategory: null };
}

/**
 * The league-style eventType the scraper prices by (NFL, NBA … Other), worked out from the event type and sub
 * category. It is internal: nobody picks it and no page shows it. A league or show it knows maps to itself (Monster
 * Jam and Disney by the event's name, as Ticketmaster files them under wider genres); anything else is priced as
 * Other. Null only when there is no event type at all.
 */
export function eventTypeFor(c: EventCategory, eventName?: string | null): string | null {
  if (!c.category) return null;
  if (/monster jam/i.test(eventName ?? '')) return 'Monster Jam';
  if (/disney/i.test(eventName ?? '')) return 'Disney';
  if (c.category === 'Sports') {
    if (c.subCategory && (LEAGUES.has(c.subCategory) || c.subCategory === 'College Football' || c.subCategory === 'Tennis')) return c.subCategory;
    if (c.subCategory === 'Wrestling') return 'WWE';
  }
  return 'Other';
}

/**
 * The event type an event has: what is stored on it, else the Ticketmaster classification kept on the event by
 * the scraper side (`discovery`), else a guess from its older eventType.
 */
export function categoryOf(e: {
  category?: string | null; subCategory?: string | null; eventType?: string | null;
  discovery?: { segment?: string | null; genre?: string | null; subGenre?: string | null } | null;
}): EventCategory {
  const stored = asCategory(e.category);
  if (stored) return { category: stored, subCategory: real(e.subCategory) };
  if (e.discovery?.segment) { const c = fromTicketmaster(e.discovery); if (c.category) return c; }
  return fromEventType(e.eventType);
}

/** Where categoryOf's answer came from, for an event with nothing stored: Ticketmaster's kept data or a guess. */
export function sourceOf(e: Parameters<typeof categoryOf>[0] & { categorySource?: string | null }): CategorySource | null {
  if (asCategory(e.category)) return (SOURCES as readonly string[]).includes(e.categorySource ?? '') ? (e.categorySource as CategorySource) : 'manual';
  if (e.discovery?.segment && fromTicketmaster(e.discovery).category) return 'ticketmaster';
  return fromEventType(e.eventType).category ? 'guess' : null;
}
