/**
 * Event categories: a main category and a sub category under it.
 *
 * Filled automatically from the Ticketmaster Discovery API classification (segment > genre > subGenre)
 * when an event is added or imported, and from eventType when Ticketmaster has nothing. Pure: no I/O here.
 */

export const CATEGORIES = ['Sports', 'Concerts', 'Arts & Theatre', 'Family', 'Other'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Suggested sub categories per main category. Any text is allowed; these just fill the pickers. */
export const SUB_CATEGORIES: Record<Category, string[]> = {
  Sports: ['NFL', 'NBA', 'MLB', 'NHL', 'WNBA', 'MLS', 'College Football', 'College Basketball', 'Soccer', 'Tennis', 'Golf', 'Wrestling', 'Boxing', 'Mixed Martial Arts', 'Motorsports/Racing', 'Hockey', 'Basketball', 'Football', 'Baseball'],
  Concerts: ['Rock', 'Pop', 'Hip-Hop/Rap', 'Country', 'R&B', 'Latin', 'Alternative', 'Dance/Electronic', 'Metal', 'Jazz', 'Classical', 'Folk', 'Religious', 'Reggae'],
  'Arts & Theatre': ['Theatre', 'Musical', 'Comedy', 'Dance', 'Opera', 'Classical', 'Magic & Illusion', 'Spectacular', 'Children\'s Theatre'],
  Family: ['Disney', 'Monster Jam', 'Circus & Specialty Acts', 'Ice Shows', 'Children\'s Music', 'Fairs & Festivals'],
  Other: [],
};

export interface EventCategory { category: Category | null; subCategory: string | null }

export function isCategory(v: unknown): v is Category {
  return typeof v === 'string' && (CATEGORIES as readonly string[]).includes(v);
}

const SEGMENT: Record<string, Category> = { sports: 'Sports', music: 'Concerts', 'arts & theatre': 'Arts & Theatre', family: 'Family' };
const LEAGUES = new Set(['NFL', 'NBA', 'MLB', 'NHL', 'WNBA', 'MLS']);
const real = (s?: string | null) => (s && s.trim() && !/^undefined$/i.test(s.trim()) ? s.trim() : null);

/** Ticketmaster segment/genre/subGenre to our category. Sports use the league (subGenre NBA) when there is one. */
export function fromTicketmaster(c: { segment?: string | null; genre?: string | null; subGenre?: string | null; name?: string | null }): EventCategory {
  const segment = real(c.segment);
  if (!segment) return { category: null, subCategory: null };
  const category = SEGMENT[segment.toLowerCase()] ?? 'Other';
  const genre = real(c.genre);
  const sub = real(c.subGenre);
  const name = c.name ?? '';
  if (/monster jam/i.test(name)) return { category: 'Family', subCategory: 'Monster Jam' };
  if (/disney/i.test(name) && category !== 'Concerts') return { category: 'Family', subCategory: 'Disney' };
  if (category === 'Sports') {
    if (sub && LEAGUES.has(sub.toUpperCase())) return { category, subCategory: sub.toUpperCase() };
    if (sub && /college|ncaa/i.test(sub) && genre && /^(football|basketball)$/i.test(genre)) return { category, subCategory: `College ${genre[0].toUpperCase()}${genre.slice(1).toLowerCase()}` };
  }
  return { category, subCategory: genre };
}

const FROM_TYPE: Record<string, EventCategory> = {
  NFL: { category: 'Sports', subCategory: 'NFL' }, NBA: { category: 'Sports', subCategory: 'NBA' },
  MLB: { category: 'Sports', subCategory: 'MLB' }, NHL: { category: 'Sports', subCategory: 'NHL' },
  WNBA: { category: 'Sports', subCategory: 'WNBA' }, MLS: { category: 'Sports', subCategory: 'MLS' },
  'College Football': { category: 'Sports', subCategory: 'College Football' }, Tennis: { category: 'Sports', subCategory: 'Tennis' },
  WWE: { category: 'Sports', subCategory: 'Wrestling' }, 'Monster Jam': { category: 'Family', subCategory: 'Monster Jam' },
  Disney: { category: 'Family', subCategory: 'Disney' },
};

/** Best guess from the older flat eventType, for events Ticketmaster could not classify. */
export function fromEventType(type?: string | null): EventCategory {
  return FROM_TYPE[type ?? ''] ?? { category: null, subCategory: null };
}

/** The eventType a category implies, so an added event gets its markup type too when it had none. */
export function eventTypeFor(c: EventCategory): string | null {
  const hit = Object.entries(FROM_TYPE).find(([, v]) => v.category === c.category && v.subCategory === c.subCategory);
  if (hit) return hit[0];
  return c.category && c.category !== 'Sports' ? 'Other' : null;
}

/**
 * The category an event belongs to: what is stored on it, else Ticketmaster's classification that the scraper side
 * already keeps on the event (`discovery`), else what its eventType implies.
 */
export function categoryOf(e: {
  category?: string | null; subCategory?: string | null; eventType?: string | null; Event_Name?: string | null;
  discovery?: { segment?: string | null; genre?: string | null; subGenre?: string | null } | null;
}): EventCategory {
  if (isCategory(e.category)) return { category: e.category, subCategory: real(e.subCategory) };
  if (e.discovery?.segment) { const c = fromTicketmaster({ ...e.discovery, name: e.Event_Name }); if (c.category) return c; }
  return fromEventType(e.eventType);
}
