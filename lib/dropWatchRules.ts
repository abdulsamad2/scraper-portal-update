/**
 * Watch areas: an event's section, row or price range an admin wants to hear about the moment a drop or price cut
 * lands there. Pure matching and wording; the job that reads new drops and sends the alert is lib/dropWatch.ts.
 */

export interface DropWatch {
  /** Ticketmaster event id, as on seat_drops.eventId */
  eventId: string;
  /** Empty means every section / every row */
  section?: string | null;
  row?: string | null;
  /** Only drops listed at or under this price; empty means any price */
  maxPrice?: number | null;
  /** Which kind of drop to hear about */
  kind?: 'any' | 'new_seats' | 'price_cut' | null;
  isActive?: boolean;
}

export interface DropForWatch {
  eventId: string; section?: string | null; row?: string | null; listPrice?: number | null;
  kind?: string | null; oldPrice?: number | null; newSeats?: string[] | null; event_name?: string | null; tags?: string | null;
}

const norm = (s: unknown) => String(s ?? '').trim().replace(/\s+/g, ' ').toUpperCase();

export function matches(drop: DropForWatch, w: DropWatch): boolean {
  if (w.isActive === false || drop.eventId !== w.eventId) return false;
  if (norm(w.section) && norm(w.section) !== norm(drop.section)) return false;
  if (norm(w.row) && norm(w.row) !== norm(drop.row)) return false;
  // A drop with no price cannot be shown to be under the limit, so a priced watch stays quiet about it
  if (w.maxPrice != null && w.maxPrice > 0 && !(drop.listPrice != null && drop.listPrice <= w.maxPrice)) return false;
  const kind = drop.kind || 'new_seats';
  return !w.kind || w.kind === 'any' || w.kind === kind;
}

/** What a watch covers, in words: "Section 101, row 5, at $120 or less, price cuts only". */
export function watchText(w: DropWatch): string {
  const parts = [w.section ? `Section ${w.section}` : 'Any section'];
  if (w.row) parts.push(`row ${w.row}`);
  if (w.maxPrice) parts.push(`at $${w.maxPrice} or less`);
  if (w.kind === 'new_seats') parts.push('new seats only');
  if (w.kind === 'price_cut') parts.push('price cuts only');
  return parts.join(', ');
}

const usd = (n: number) => `$${n.toFixed(2)}`;
/** The alert, one line: what happened, where, and for how much. */
export function alertText(drop: DropForWatch, eventName?: string | null): string {
  const cut = drop.kind === 'price_cut';
  const pct = cut && drop.oldPrice && drop.listPrice != null ? Math.round((1 - drop.listPrice / drop.oldPrice) * 100) : null;
  const what = cut ? `Price cut${pct ? ` ${pct}%` : ''}` : 'New seats';
  const seats = drop.newSeats?.length ? `, seats ${drop.newSeats.join(', ')}` : '';
  const price = drop.listPrice != null ? ` at ${usd(drop.listPrice)}${cut && drop.oldPrice ? ` (was ${usd(drop.oldPrice)})` : ''}` : '';
  return `${what} in a watched area: ${eventName || drop.event_name || drop.eventId}, section ${drop.section}, row ${drop.row}${seats}${price}${drop.tags ? `, ${drop.tags}` : ''}`;
}

/** Several alerts as one WhatsApp message: the first few in full, the rest as a count. */
export function bundleText(texts: string[], max = 5): string {
  const shown = texts.slice(0, max).map((t) => `• ${t}`);
  if (texts.length > max) shown.push(`…and ${texts.length - max} more. Open Seat Drops in the portal.`);
  return shown.join('\n');
}
