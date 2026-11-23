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
