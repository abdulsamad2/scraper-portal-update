/**
 * Ticketmaster Discovery API Client
 *
 * Searches events via the Discovery v2 API and returns normalised results
 * that can be directly mapped to the portal's Event model.
 *
 * Docs: https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/
 */

const TM_BASE = 'https://app.ticketmaster.com/discovery/v2';

/** The Discovery API key. Some installs name it Discover_API in their settings; either works. */
export const ticketmasterKey = () => (process.env.TICKETMASTER_API_KEY || process.env.Discover_API || '').trim();

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface TMPresale {
  name: string;
  startDateTime: string;
  endDateTime: string;
}

export interface TMAttraction {
  name: string;
  upcomingEvents: number;
  twitter?: string;
  instagram?: string;
  facebook?: string;
  spotify?: string;
  youtube?: string;
}

export interface TMEvent {
  /** Ticketmaster event ID (used as Event_ID) */
  id: string;
  name: string;
  url: string;
  dateTime: string;          // ISO 8601
  localDate: string;         // YYYY-MM-DD
  localTime: string;         // HH:mm:ss
  venue: string;
  venueCity: string;
  venueState: string;
  imageUrl: string;
  classification: string;    // e.g. "Music > Rock"
  segment: string;           // e.g. "Sports", "Music"
  genre: string;             // e.g. "Basketball", "Rock"
  subGenre: string;          // e.g. "NBA", "Pop"
  priceMin: number | null;
  priceMax: number | null;
  status: string;            // onsale, offsale, canceled, postponed, rescheduled
  saleStart: string;
  saleEnd: string;
  pleaseNote: string;
  // Enhanced fields
  presaleCount: number;
  presales: TMPresale[];
  ticketLimit: string;
  safeTix: boolean;
  seatmapUrl: string;
  promoter: string;
  attractions: TMAttraction[];
  venueCapacity: number | null;
  accessibility: string;
}

export interface TMSearchParams {
  keyword?: string;
  venueId?: string;
  city?: string;
  stateCode?: string;
  localStartDateTime?: string;  // Date or datetime, no Z (e.g. 2026-03-07)
  localEndDateTime?: string;    // Date or datetime, no Z (e.g. 2026-03-07)
  classificationName?: string;
  size?: number;
  page?: number;
  sort?: string;
}

export interface TMSearchResult {
  events: TMEvent[];
  total: number;
  page: number;
  totalPages: number;
}

/**
 * Search events using the Ticketmaster Discovery API.
 */
export async function searchEvents(params: TMSearchParams): Promise<TMSearchResult> {
  const apiKey = ticketmasterKey();
  if (!apiKey) {
    throw new Error('The Ticketmaster Discovery API key is not set (TICKETMASTER_API_KEY or Discover_API)');
  }

  const qs = new URLSearchParams();
  qs.set('apikey', apiKey);
  qs.set('locale', '*');
  qs.set('size', String(params.size ?? 20));
  qs.set('page', String(params.page ?? 0));
  qs.set('sort', params.sort ?? 'date,asc');
  qs.set('countryCode', 'US');
  qs.set('source', 'ticketmaster');

  if (params.keyword) qs.set('keyword', params.keyword);
  if (params.venueId) qs.set('venueId', params.venueId);
  if (params.city) qs.set('city', params.city);
  if (params.stateCode) qs.set('stateCode', params.stateCode);
  if (params.localStartDateTime) {
    // Append T00:00:00 if only a date was provided
    const start = params.localStartDateTime.includes('T') ? params.localStartDateTime : `${params.localStartDateTime}T00:00:00`;
    qs.set('localStartDateTime', start);
  }
  if (params.localEndDateTime) {
    // Append T23:59:59 if only a date was provided
    const end = params.localEndDateTime.includes('T') ? params.localEndDateTime : `${params.localEndDateTime}T23:59:59`;
    qs.set('localEndDateTime', end);
  }
  if (params.classificationName) qs.set('classificationName', params.classificationName);

  const url = `${TM_BASE}/events.json?${qs.toString()}`;

  const res = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Ticketmaster API error ${res.status}: ${text}`);
  }

  const data = await res.json();

  // Handle empty results
  if (!data._embedded?.events) {
    return { events: [], total: 0, page: 0, totalPages: 0 };
  }

  const events: TMEvent[] = data._embedded.events.map((ev: any) => {
    const venue = ev._embedded?.venues?.[0];
    const classification = ev.classifications?.[0];
    const prices = ev.priceRanges?.[0];
    const images = ev.images ?? [];
    // Pick the best image (prefer 16_9 ratio, decent size)
    const image = images.find((i: any) => i.ratio === '16_9' && i.width >= 500)
      || images.find((i: any) => i.ratio === '16_9')
      || images[0];

    const classLabel = [
      classification?.segment?.name,
      classification?.genre?.name,
    ].filter(Boolean).join(' > ');

    const sales = ev.sales?.public;
    const presales: TMPresale[] = (ev.sales?.presales || []).map((p: any) => ({
      name: p.name || '',
      startDateTime: p.startDateTime || '',
      endDateTime: p.endDateTime || '',
    }));

    const attractions: TMAttraction[] = (ev._embedded?.attractions || []).map((a: any) => {
      const ext = a.externalLinks || {};
      return {
        name: a.name || '',
        upcomingEvents: a.upcomingEvents?._total ?? 0,
        twitter: ext.twitter?.[0]?.url,
        instagram: ext.instagram?.[0]?.url,
        facebook: ext.facebook?.[0]?.url,
        spotify: ext.spotify?.[0]?.url,
        youtube: ext.youtube?.[0]?.url,
      };
    });

    return {
      id: ev.id,
      name: ev.name,
      url: ev.url,
      dateTime: ev.dates?.start?.dateTime || '',
      localDate: ev.dates?.start?.localDate || '',
      localTime: ev.dates?.start?.localTime || '',
      venue: venue?.name || '',
      venueCity: venue?.city?.name || '',
      venueState: venue?.state?.stateCode || '',
      imageUrl: image?.url || '',
      classification: classLabel || '',
      segment: classification?.segment?.name || '',
      genre: classification?.genre?.name || '',
      subGenre: classification?.subGenre?.name || '',
      priceMin: prices?.min ?? null,
      priceMax: prices?.max ?? null,
      status: ev.dates?.status?.code || '',
      saleStart: sales?.startDateTime || '',
      saleEnd: sales?.endDateTime || '',
      pleaseNote: ev.pleaseNote || '',
      presaleCount: presales.length,
      presales,
      ticketLimit: ev.ticketLimit?.info || '',
      safeTix: ev.ticketing?.safeTix?.enabled ?? false,
      seatmapUrl: ev.seatmap?.staticUrl || '',
      promoter: ev.promoter?.name || '',
      attractions,
      venueCapacity: venue?.upcomingEvents?._total ?? null,
      accessibility: ev.accessibility?.info || '',
    };
  });

  const pageInfo = data.page || {};
  const size = pageInfo.size || params.size || 20;
  // Ticketmaster API deep paging limit: page * size must be < 1000
  const maxPages = Math.floor(999 / size);

  return {
    events,
    total: pageInfo.totalElements ?? events.length,
    page: pageInfo.number ?? 0,
    totalPages: Math.min(pageInfo.totalPages ?? 1, maxPages),
  };
}

/**
 * Get a single event by Ticketmaster ID.
 */
export async function getEventById(tmEventId: string): Promise<TMEvent | null> {
  const apiKey = ticketmasterKey();
  if (!apiKey) throw new Error('The Ticketmaster Discovery API key is not set (TICKETMASTER_API_KEY or Discover_API)');

  const url = `${TM_BASE}/events/${encodeURIComponent(tmEventId)}.json?apikey=${apiKey}&locale=*`;

  const res = await fetch(url, {
    next: { revalidate: 0 },
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    if (res.status === 404) return null;
    throw new Error(`Ticketmaster API error ${res.status}`);
  }

  const ev = await res.json();
  const venue = ev._embedded?.venues?.[0];
  const classification = ev.classifications?.[0];
  const prices = ev.priceRanges?.[0];
  const images = ev.images ?? [];
  const image = images.find((i: any) => i.ratio === '16_9' && i.width >= 500)
    || images.find((i: any) => i.ratio === '16_9')
    || images[0];

  const classLabel = [
    classification?.segment?.name,
    classification?.genre?.name,
  ].filter(Boolean).join(' > ');

  const sales = ev.sales?.public;
  const presales: TMPresale[] = (ev.sales?.presales || []).map((p: any) => ({
    name: p.name || '',
    startDateTime: p.startDateTime || '',
    endDateTime: p.endDateTime || '',
  }));

  const attractions: TMAttraction[] = (ev._embedded?.attractions || []).map((a: any) => {
    const ext = a.externalLinks || {};
    return {
      name: a.name || '',
      upcomingEvents: a.upcomingEvents?._total ?? 0,
      twitter: ext.twitter?.[0]?.url,
      instagram: ext.instagram?.[0]?.url,
      facebook: ext.facebook?.[0]?.url,
      spotify: ext.spotify?.[0]?.url,
      youtube: ext.youtube?.[0]?.url,
    };
  });

  return {
    id: ev.id,
    name: ev.name,
    url: ev.url,
    dateTime: ev.dates?.start?.dateTime || '',
    localDate: ev.dates?.start?.localDate || '',
    localTime: ev.dates?.start?.localTime || '',
    venue: venue?.name || '',
    venueCity: venue?.city?.name || '',
    venueState: venue?.state?.stateCode || '',
    imageUrl: image?.url || '',
    classification: classLabel || '',
    segment: classification?.segment?.name || '',
    genre: classification?.genre?.name || '',
    subGenre: classification?.subGenre?.name || '',
    priceMin: prices?.min ?? null,
    priceMax: prices?.max ?? null,
    status: ev.dates?.status?.code || '',
    saleStart: sales?.startDateTime || '',
    saleEnd: sales?.endDateTime || '',
    pleaseNote: ev.pleaseNote || '',
    presaleCount: presales.length,
    presales,
    ticketLimit: ev.ticketLimit?.info || '',
    safeTix: ev.ticketing?.safeTix?.enabled ?? false,
    seatmapUrl: ev.seatmap?.staticUrl || '',
    promoter: ev.promoter?.name || '',
    attractions,
    venueCapacity: null,
    accessibility: ev.accessibility?.info || '',
  };
}

/** Words of a name worth comparing: lower case, no punctuation, no filler. */
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !['the', 'and', 'vs.', 'vs', 'at'].includes(w)));
const overlap = (a: string, b: string) => { const A = words(a), B = words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n; };

/**
 * Find an event's Ticketmaster classification.
 *
 * The id we store is the hex id from the event link, which the Discovery API does not know (it answers 404), so
 * this searches the event's day: first by its name, then, if that finds nothing, by its venue. Of what comes back
 * it takes the event at the same venue whose name shares the most words with ours.
 * Returns null on no API key, no match, or any API error: finding the type must never block adding an event.
 */
export async function findClassification(ev: { Event_ID?: string; Event_Name?: string; Event_DateTime?: Date | string; Venue?: string }) {
  if (!ticketmasterKey()) return null;
  try {
    // A Discovery id (not the 16-character hex one) can be asked for directly
    if (ev.Event_ID && !/^[0-9A-Fa-f]{16}$/.test(ev.Event_ID)) {
      const byId = await getEventById(ev.Event_ID).catch(() => null);
      if (byId?.segment) return byId;
    }
    const t = ev.Event_DateTime ? new Date(ev.Event_DateTime) : null;
    const day = t && !isNaN(t.getTime()) ? t.toISOString().slice(0, 10) : '';
    const name = (ev.Event_Name ?? '').trim(), venue = (ev.Venue ?? '').split(',')[0].trim();
    if (!day || !name) return null;
    const pick = (events: TMEvent[]) => {
      const here = venue ? events.filter((e) => overlap(e.venue, venue) > 0) : events;
      const ranked = (here.length ? here : events).map((e) => ({ e, n: overlap(e.name, name) })).sort((a, b) => b.n - a.n);
      // The names must agree: one shared word at the same venue on the same day, two anywhere else. A lone event
      // at the venue is not taken on that alone: an arena has a concert on a night the team is away.
      const best = ranked[0];
      return best && best.e.segment && best.n >= (here.length ? 1 : 2) ? best.e : null;
    };
    if (name) {
      const { events } = await searchEvents({ keyword: name, localStartDateTime: day, localEndDateTime: day, size: 20 });
      const hit = pick(events);
      if (hit) return hit;
    }
    if (venue) {
      const { events } = await searchEvents({ keyword: venue, localStartDateTime: day, localEndDateTime: day, size: 20 });
      return pick(events.filter((e) => overlap(e.venue, venue) > 0));
    }
    return null;
  } catch (err) {
    console.warn('Ticketmaster classification lookup failed:', (err as Error).message);
    return null;
  }
}
