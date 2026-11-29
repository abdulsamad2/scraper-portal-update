/**
 * Keep part of the cut. A price-cut or undercut drop is listed at our usual markup over its new, lower cost, which
 * passes the whole cut on to the buyer. Keeping a share of the cut lists it higher: still well under what it was
 * (or under its section), with the difference as extra margin. Pure; lib/dropJoins.ts decides which listings get it.
 */

/** No listing is ever lifted by more than this, however deep the cut. */
export const MAX_FACTOR = 2;
export const MAX_KEEP_PCT = 75;

/**
 * What to multiply the list price by. cutPct is how far under the old price (or the section) the listing came in;
 * keepPct is the share of that cut to keep. A 40% cut with 25% kept is listed 30% under instead: ×1.167.
 */
export function keepFactor(cutPct: number | null | undefined, keepPct: number | null | undefined): number {
  const c = Number(cutPct) / 100, k = Math.min(Number(keepPct), MAX_KEEP_PCT) / 100;
  if (!(c > 0 && c < 1) || !(k > 0)) return 1;
  return Math.min(MAX_FACTOR, (1 - c * (1 - k)) / (1 - c));
}
