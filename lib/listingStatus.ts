/**
 * Once a day, where our listings are actually live. Automatiq's inventory list
 * says, per listing and marketplace, whether it is synced, excluded or failing.
 * A listing that is not live on a marketplace cannot sell there, so "does not
 * sell on Vivid" has to be read next to "is not on Vivid".
 *
 * Pure: the daily read and its storage are in lib/listingStatusData.ts.
 */

/** [live, excluded, not synced, with an error] */
export type StatusCounts = [number, number, number, number];
export interface ListingStatus {
  date: string;
  at: Date;
  listings: number;
  /** mapping_id -> marketplace -> counts */
  byEvent: Map<string, Record<string, StatusCounts>>;
  /** marketplace -> its commonest errors, most frequent first */
  errors: Record<string, Array<[string, number]>>;
}

export interface ApiListing { inventory_id?: string | number; event_id?: string | number; exchanges?: Array<{ exchange?: string; synced?: boolean | null; excluded?: boolean | null; error?: unknown }> }

/** "[\"Listing price exceeds the maximum…\"]" and Elixir tuples, down to a short readable line. */
export function cleanError(e: unknown): string {
  const s = typeof e === 'string' ? e : JSON.stringify(e);
  const quoted = s.match(/"message"\s*=>\s*"([^"]+)|\["([^"]+)/);
  return (quoted?.[1] ?? quoted?.[2] ?? s).replace(/\s+/g, ' ').trim().slice(0, 90);
}

/** Pure: Automatiq's listings -> counts per event and marketplace. Repeated listings (paging while it changes) count once. */
export function tallyListings(rows: ApiListing[]): Pick<ListingStatus, 'listings' | 'byEvent' | 'errors'> {
  const seen = new Set<string>();
  const byEvent: ListingStatus['byEvent'] = new Map();
  const errs = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const id = String(r.inventory_id ?? '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const ev = byEvent.get(String(r.event_id ?? '')) ?? byEvent.set(String(r.event_id ?? ''), {}).get(String(r.event_id ?? ''))!;
    for (const x of r.exchanges ?? []) {
      const k = x.exchange || 'unknown';
      const c = ev[k] ?? (ev[k] = [0, 0, 0, 0]);
      c[x.synced ? 0 : x.excluded ? 1 : 2]++;
      if (x.error) {
        c[3]++;
        const m = errs.get(k) ?? errs.set(k, new Map()).get(k)!;
        const msg = cleanError(x.error);
        m.set(msg, (m.get(msg) ?? 0) + 1);
      }
    }
  }
  return {
    listings: seen.size, byEvent,
    errors: Object.fromEntries([...errs].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1]).slice(0, 3)])),
  };
}

export interface MarketListing { key: string; total: number; live: number; excluded: number; notSynced: number; errors: number; liveShare: number; topError: string | null }

/** Per marketplace, across the given events (all of them when none are given). Most live first. */
export function marketListing(status: Pick<ListingStatus, 'byEvent' | 'errors'>, only?: Set<string>): MarketListing[] {
  const sum = new Map<string, StatusCounts>();
  for (const [ev, markets] of status.byEvent) {
    if (only && !only.has(ev)) continue;
    for (const [k, c] of Object.entries(markets)) {
      const t = sum.get(k) ?? sum.set(k, [0, 0, 0, 0]).get(k)!;
      for (let i = 0; i < 4; i++) t[i] += c[i];
    }
  }
  return [...sum].map(([key, [live, excluded, notSynced, errors]]) => {
    const total = live + excluded + notSynced;
    return { key, total, live, excluded, notSynced, errors, liveShare: total ? (live / total) * 100 : 0, topError: status.errors[key]?.[0]?.[0] ?? null };
  }).sort((a, b) => b.liveShare - a.liveShare || b.total - a.total);
}
