/**
 * Price Guard — keeps a listing out of the CSV when Ticketmaster shows it
 * far below the seats around it (Spurs, Nov 3 2026: section 127 row 19 at $25.63
 * in a section selling around $200; we listed it, it sold, the seats were gone).
 *
 * Pure: no DB, no imports, so test/priceGuard.test.mjs drives it directly.
 *
 * Shaped by a dry run on 153,362 live listings (playwright/scripts/priceGuardTest.mjs):
 *  - Standard and resale each have their own percentage (asked for by the
 *    business, Nov 17 2026), set on the Export CSV page; 0 switches that type
 *    off. Standard tickets are priced by the venue, so a cheap back row there is
 *    a real price: on the smaller database 707 of the 751 listings held at 50%
 *    were standard. Keep the standard percentage low.
 *  - No "cheaper than every seat one level up" rule: it flagged 2,711 real
 *    listings (one NASCAR race lost 1,552 of 2,139).
 *  - Default 30%. On the larger live database (537,846 listings, 619 events) that
 *    held 42 resale listings; 40% held 408 and 50% held 2,198, mostly ordinary
 *    cheap seats. Standard was not counted in that run. The Spurs row was at 13%.
 */
export const DEFAULT_PRICE_GUARD_PCT = 30;

/** Fewer listings than this is not enough to call a middle price. */
const MIN_COMPARE = 5;

export interface GuardListing {
  section: string;
  /** Ticketmaster's per-seat price with fees (inventory.cost), before our markup. */
  price: number;
  /** Resale (fan or broker) rather than standard: decides which percentage applies. */
  isResale: boolean;
}

/** The percentage for each ticket type. 0 switches the guard off for that type. */
export interface PriceGuardPcts {
  resale: number;
  standard: number;
}

export interface GuardVerdict {
  reason: 'section median' | 'level median' | 'no price';
  /** The middle price it was compared with. */
  ref?: number;
  /** price / ref */
  ratio?: number;
}

/**
 * The event's own setting, the default when it has none. 0 switches the guard off.
 * The default is the one saved on the Export CSV page; DEFAULT_PRICE_GUARD_PCT
 * only stands in until one has been saved.
 */
export function priceGuardPctFor(eventPct: unknown, defaultPct: unknown = DEFAULT_PRICE_GUARD_PCT): number {
  return pctOr(eventPct, pctOr(defaultPct, DEFAULT_PRICE_GUARD_PCT));
}

/** An event's own settings, one per ticket type. null or unset = use the default. */
export interface EventPriceGuard {
  resale?: unknown;
  standard?: unknown;
}

/**
 * The percentages one event is judged with: for each ticket type, the event's
 * own setting, or the default from the Export CSV page when it has none.
 */
export function priceGuardPctsFor(event?: EventPriceGuard | null, defaults?: Partial<PriceGuardPcts> | null): PriceGuardPcts {
  return {
    resale: priceGuardPctFor(event?.resale, defaults?.resale),
    standard: priceGuardPctFor(event?.standard, defaults?.standard),
  };
}

function pctOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return value === null || value === undefined || !Number.isFinite(n) ? fallback : Math.min(100, Math.max(0, n));
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** "127" → 1, "224" → 2. Lofts, suites, floor and GA have no level and are left alone. */
function levelOf(section: string): number | null {
  return /^\d{3,4}$/.test(section) ? Math.floor(Number(section) / 100) : null;
}

/**
 * Judge every listing of ONE event. Returns one verdict per listing, same order:
 * null when it may be listed, otherwise why it is held.
 *
 * The middle price is taken over every listing in the section (standard and
 * resale, the judged one included); a section with fewer than MIN_COMPARE
 * listings falls back to its whole level, and with nothing to compare against
 * the listing is let through.
 */
export function priceGuard(listings: GuardListing[], pcts: PriceGuardPcts): Array<GuardVerdict | null> {
  if (!(pcts.resale > 0) && !(pcts.standard > 0)) return listings.map(() => null);

  const bySection = new Map<string, number[]>();
  const byLevel = new Map<number, number[]>();
  for (const l of listings) {
    if (!(l.price > 0)) continue;
    const sec = bySection.get(l.section);
    if (sec) sec.push(l.price); else bySection.set(l.section, [l.price]);
    const lvl = levelOf(l.section);
    if (lvl !== null) {
      const lev = byLevel.get(lvl);
      if (lev) lev.push(l.price); else byLevel.set(lvl, [l.price]);
    }
  }

  const medians = new Map<number[], number>();
  const medianOf = (pool: number[]) => {
    let m = medians.get(pool);
    if (m === undefined) { m = median(pool); medians.set(pool, m); }
    return m;
  };

  return listings.map((l) => {
    const pct = l.isResale ? pcts.resale : pcts.standard;
    if (!(pct > 0)) return null;
    if (!(l.price > 0)) return { reason: 'no price' };
    const section = bySection.get(l.section) ?? [];
    const lvl = levelOf(l.section);
    const level = lvl === null ? undefined : byLevel.get(lvl);
    const pool: [GuardVerdict['reason'], number[]] | null =
      section.length >= MIN_COMPARE ? ['section median', section]
        : level && level.length >= MIN_COMPARE ? ['level median', level]
          : null;
    if (!pool) return null;
    const ref = medianOf(pool[1]);
    return l.price < (ref * pct) / 100 ? { reason: pool[0], ref, ratio: l.price / ref } : null;
  });
}
