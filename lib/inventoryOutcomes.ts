/**
 * Orders and the listings behind them. Each order is read through the listing it sold from: its ticket type, and
 * the last thing that listing did before the sale (came in through a drop, had its price cut, or sat unchanged
 * for days), with how soon after that the order came. Counting orders and NLAs by those answers "which inventory
 * brings orders" and "which inventory ends as NLA".
 * Pure: the page loads orders, this labels and counts them. The listing link itself is recorded when an order
 * arrives (lib/orderOrigin for the listing's history, lib/orderCheck for portal and SeatScouts).
 */
import { minutesText, type OrderOrigin } from './orderOriginRules.ts';

/** What lib/orderCheck records on an order when it first arrives. */
export interface OrderCheck {
  at: string;
  /** The order's seats in our portal: still listed, gone (Ticketmaster no longer shows them), or the event is not in the portal */
  portal?: 'listed' | 'gone' | 'no_event' | null;
  /** SeatScouts still had the listing when the order arrived */
  sync?: 'had' | 'missing' | null;
  /** Standard / Resale · fan / Resale · broker, from the portal row or SeatScouts tags */
  ticketType?: string | null;
}

export interface InvOrder {
  status?: string | null; reason?: string | null; total?: number | null; order_date?: unknown;
  from_csv?: boolean | null; inventory_tags?: string | null;
  origin?: Partial<OrderOrigin> | null; check?: OrderCheck | null;
}

const typeFromTags = (t?: string | null) => {
  const s = String(t ?? '').toUpperCase();
  if (s.includes('BROKER')) return 'Resale (broker)';
  if (s.includes('RESALE') || s.includes('FAN')) return 'Resale (fan)';
  if (s.includes('STANDARD')) return 'Standard';
  return null;
};

export const TYPE_ORDER = ['Standard', 'Resale (fan)', 'Resale (broker)', 'POS listing (not our CSV)', 'Not recorded'];
/** The ticket type of the listing an order sold from. POS listings are the ones that did not come from our CSV. */
export function ticketType(o: InvOrder): string {
  if (o.from_csv === false) return 'POS listing (not our CSV)';
  return typeFromTags(o.inventory_tags) ?? typeFromTags(o.origin?.ticketType) ?? typeFromTags(o.check?.ticketType) ?? 'Not recorded';
}

export type ChangeKey = 'drop_new' | 'drop_cut' | 'drop_undercut' | 'drop_back' | 'cut' | 'raise' | 'seats' | 'day' | 'week' | 'old';
type Tone = 'sky' | 'amber' | 'rose' | 'violet' | 'slate' | 'teal';
/** How a listing came to be on sale as it was when it sold. The first four came in through the drop hold. */
export const CHANGES: Array<{ key: ChangeKey; label: string; tone: Tone; drop?: boolean }> = [
  { key: 'drop_new', label: 'Drop: new seats', tone: 'sky', drop: true },
  { key: 'drop_cut', label: 'Drop: price cut', tone: 'amber', drop: true },
  { key: 'drop_undercut', label: 'Drop: undercut its section', tone: 'rose', drop: true },
  { key: 'drop_back', label: 'Drop: seats came back', tone: 'sky', drop: true },
  { key: 'cut', label: 'Price cut, not held', tone: 'amber' },
  { key: 'raise', label: 'Price raised', tone: 'violet' },
  { key: 'seats', label: 'Seats changed', tone: 'slate' },
  { key: 'day', label: 'No change, under 1 day', tone: 'teal' },
  { key: 'week', label: 'No change, 1–7 days', tone: 'teal' },
  { key: 'old', label: 'No change, over 7 days', tone: 'teal' },
];

/** The last thing the listing did before it sold; null when the order is not linked to a listing. */
export function lastChange(o: InvOrder): ChangeKey | null {
  const g = o.origin;
  if (!g?.found) return null;
  switch (g.source) {
    case 'drop_new_seats': return 'drop_new';
    case 'drop_price_cut': return 'drop_cut';
    case 'drop_undercut': return 'drop_undercut';
    case 'drop_returned': return 'drop_back';
    case 'price_cut': return 'cut';
    case 'price_raise': return 'raise';
    case 'changed': return 'seats';
    default: { const m = g.minutesListed; return m != null && m < 1440 ? 'day' : m != null && m < 10080 ? 'week' : 'old'; }
  }
}

/**
 * Minutes from the listing going on sale as it was to the order: for a held drop, from the moment it joined the
 * CSV; otherwise from its last change.
 */
export function soldAfter(o: InvOrder): number | null {
  const g = o.origin;
  if (!g?.found) return null;
  const joined = g.drop?.joinedAt ? new Date(g.drop.joinedAt).getTime() : NaN;
  const at = new Date(o.order_date as string).getTime();
  if (Number.isFinite(joined) && Number.isFinite(at) && at >= joined) return Math.round((at - joined) / 60_000);
  return g.minutesListed ?? null;
}

/** How deep the cut was, as a positive percent: a held drop's own figure, else the move from the previous price. */
export function cutDepth(o: InvOrder): number | null {
  const g = o.origin;
  if (g?.drop?.cutPct != null) return Math.round(g.drop.cutPct);
  return g?.changePct != null && g.changePct < 0 ? Math.round(-g.changePct) : null;
}

const usd = (n?: number | null) => (n == null ? '' : `$${n.toFixed(2)}`);
const capital = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/**
 * The last change in one line: "Price cut 12% ($210.00 → $185.00), sold 3h 20m later", or for a held drop
 * "Undercut its section by 35%. Held 20m, sold 48m after joining the CSV".
 */
export function changeLine(o: InvOrder): string {
  const g = o.origin, k = lastChange(o);
  if (!g || !k) return 'Listing not linked';
  const after = soldAfter(o), cut = cutDepth(o);
  const move = g.prevPrice != null && g.price != null ? ` (${usd(g.prevPrice)} → ${usd(g.price)})` : '';
  if (k === 'day' || k === 'week' || k === 'old') return `No change for ${minutesText(g.minutesListed)}`;
  if (k === 'cut' || k === 'raise' || k === 'seats') {
    const text = k === 'cut' ? `Price cut${cut ? ` ${cut}%` : ''}${move}`
      : k === 'raise' ? `Price raised${g.changePct ? ` ${Math.round(g.changePct)}%` : ''}${move}` : 'Seats in the listing changed';
    return after != null ? `${text}, sold ${minutesText(after)} later` : text;
  }
  const what = k === 'drop_new' ? 'New seats appeared' : k === 'drop_back' ? 'Seats came back after being gone'
    : k === 'drop_cut' ? `Price cut${cut ? ` ${cut}%` : ''}` : `Undercut its section${cut ? ` by ${cut}%` : ''}`;
  const tail = [g.drop?.heldMin != null ? `held ${minutesText(g.drop.heldMin)}` : '', after != null ? `sold ${minutesText(after)} after joining the CSV` : ''].filter(Boolean).join(', ');
  return tail ? `${what}. ${capital(tail)}` : what;
}

/** Was the inventory in our CSV when it sold? */
export function inCsv(o: InvOrder): string {
  if (o.from_csv === false) return 'No, POS listing';
  if (o.origin?.found && o.origin.pulledMin != null) return `Pulled ${minutesText(o.origin.pulledMin)} before the sale`;
  return 'Yes';
}
/** Were the seats still in our portal when the order arrived? */
export function inPortal(o: InvOrder): string {
  const p = o.check?.portal;
  return p === 'listed' ? 'Yes, still listed' : p === 'gone' ? 'No, seats gone' : p === 'no_event' ? 'Event not in portal' : 'Not recorded';
}
/** Did SeatScouts have the listing? Recorded on arrival; for older orders the NLA reason sometimes says. */
export function inSync(o: InvOrder): string {
  if (o.from_csv === false) return 'POS listing, not ours';
  if (o.check?.sync === 'had') return 'Yes';
  if (o.check?.sync === 'missing') return 'No, gone when the order came';
  if (o.reason === 'inventory_unknown' || o.reason === 'inventory_not_found') return 'No (per NLA reason)';
  return 'Not recorded';
}

export interface Group {
  key: string; label: string; orders: number; nla: number; revenue: number;
  /** Middle value of soldAfter and cutDepth over the group's orders, where known */
  soldAfter?: number | null; cut?: number | null;
}

/** Orders, NLAs and sales per answer. Answers named in `order` come first, in that order; orders with no answer are left out. */
export function countBy(orders: InvOrder[], of: (o: InvOrder) => string | null, order: string[] = []): Group[] {
  const m = new Map<string, Group>();
  for (const o of orders) {
    const key = of(o);
    if (!key) continue;
    const g = m.get(key) ?? m.set(key, { key, label: key, orders: 0, nla: 0, revenue: 0 }).get(key)!;
    g.orders++; g.revenue += Number(o.total) || 0;
    if (o.status === 'rejected') g.nla++;
  }
  return [...m.values()].sort((a, b) => {
    const ia = order.indexOf(a.key), ib = order.indexOf(b.key);
    return ia >= 0 && ib >= 0 ? ia - ib : ia >= 0 ? -1 : ib >= 0 ? 1 : b.orders - a.orders;
  });
}

const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);

/** Linked orders by what their listing last did, each with how soon it typically sold and how deep the cut was. */
export function changeGroups(orders: InvOrder[]): Group[] {
  const label = Object.fromEntries(CHANGES.map((c) => [c.key, c.label]));
  return countBy(orders, lastChange, CHANGES.map((c) => c.key)).map((g) => {
    const mine = orders.filter((o) => lastChange(o) === g.key);
    const cuts = mine.map(cutDepth).filter((n): n is number => n != null);
    return {
      ...g, label: label[g.key],
      soldAfter: median(mine.map(soldAfter).filter((n): n is number => n != null)),
      cut: g.key === 'drop_cut' || g.key === 'drop_undercut' || g.key === 'cut' ? median(cuts) : null,
    };
  });
}
