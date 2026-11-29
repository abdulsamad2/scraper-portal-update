/**
 * Two export holds that do not depend on the drop tracker logging things on time.
 * Measured 23 Nov 2026: half the seats the tracker marked gone were back in inventory
 * within three hours, and two thirds of those returns had no new drop record, so they
 * went out unprotected, sold, and vanished again (NLA). And a price cut that reached
 * nine sections was logged for one. Pure: the reads are in actions/csvActions.tsx.
 */

const num = (v: string | undefined, fallback: number) => (Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : fallback);

/** Minutes seats stay held after going gone once; each further time adds as much again. 0 switches the hold off. */
export const RETURN_HOLD_MIN = num(process.env.DROP_RETURN_HOLD_MIN, 60);
/** The longest a flapping block is held after it last went gone. Also how far back gone drops are read. */
export const RETURN_HOLD_CAP_MIN = num(process.env.DROP_RETURN_HOLD_CAP_MIN, 360);
/** A listing newer than the drop hold is kept back when it is this much cheaper than the section's cheapest settled listing. 0 switches it off. */
export const UNDERCUT_PCT = num(process.env.DROP_UNDERCUT_PCT, 25);

/** How long seats are held after they last went gone, given how many times they went gone in the look-back window. */
export function returnHoldMs(timesGone: number, baseMin = RETURN_HOLD_MIN, capMin = RETURN_HOLD_CAP_MIN): number {
  if (timesGone <= 0 || baseMin <= 0) return 0;
  return Math.min(capMin, baseMin * timesGone) * 60_000;
}

/** Seats that went gone and may be back: held while the last disappearance is more recent than their hold. */
export function heldAfterGone(timesGone: number, lastGoneAt: number, now: number, baseMin = RETURN_HOLD_MIN, capMin = RETURN_HOLD_CAP_MIN): boolean {
  return now - lastGoneAt < returnHoldMs(timesGone, baseMin, capMin);
}

/** A new price well under everything settled in its section: a cut the tracker may not have logged. No settled price to compare with: not held. */
export function isUndercut(price: number | null | undefined, settledMin: number | null | undefined, pct = UNDERCUT_PCT): boolean {
  if (!pct || !(Number(price) > 0) || !(Number(settledMin) > 0)) return false;
  return Number(price) < Number(settledMin) * (1 - pct / 100);
}

/** How far under `ref` a price sits, as a whole %. Null when either is missing. */
export function cutPct(price: number | null | undefined, ref: number | null | undefined): number | null {
  if (!(Number(price) > 0) || !(Number(ref) > 0)) return null;
  return Math.round((1 - Number(price) / Number(ref)) * 100);
}

/**
 * The undercut hold that covers a drop, if any: same section and row, and at least one seat in common (a drop
 * lists the seats that appeared; the held listing may be the wider block they sit in). `holds` are the undercut
 * holds already narrowed to the drop's event.
 */
export function undercutFor<T extends { section?: string | null; row?: string | null; seats?: string | null }>(
  drop: { section: string; row: string; newSeats: string[] }, holds: T[],
): T | null {
  const t = (v: unknown) => String(v ?? '').trim().toUpperCase();
  const mine = new Set(drop.newSeats.map(t));
  return holds.find((h) => t(h.section) === t(drop.section) && t(h.row) === t(drop.row) && String(h.seats ?? '').split(',').some((x) => mine.has(t(x)))) ?? null;
}

/** What became of a listing after a hold let it into the CSV, from the orders placed on it. A rejection is the NLA we are after, so it wins. */
export function joinOutcome(orders: Array<{ status?: string | null }>): 'nla' | 'sold' | 'open' | 'none' {
  if (orders.some((o) => o.status === 'rejected')) return 'nla';
  if (orders.some((o) => ['delivered', 'confirmed', 'confirmed_delay', 'delivery_problem'].includes(String(o.status)))) return 'sold';
  return orders.length ? 'open' : 'none';
}

const escapeRx =(v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The drops search, as MongoDB conditions that must all hold. Each word narrows the list, so
 * "raiders 527 17" finds the Raiders event, section 527, row 17. A number, or a short code such
 * as "A" or "GA", matches a section or row exactly ("17" must not find section 117, or an event
 * id that happens to contain 17); a longer word is looked for inside the event name and venue,
 * and also matches a section or row of exactly that name.
 */
export function dropSearchClauses(search: string | null | undefined): Array<{ $or: Array<Record<string, unknown>> }> {
  return String(search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8).map((word) => {
    const exact = { $regex: `^${escapeRx(word)}$`, $options: 'i' };
    const inside = { $regex: escapeRx(word), $options: 'i' };
    const code = /^\d+$/.test(word) || word.length <= 2;
    return { $or: code
      ? [{ section: exact }, { row: exact }]
      : [{ joinedName: inside }, { joinedVenue: inside }, { section: exact }, { row: exact }, { eventId: exact }] };
  });
}
