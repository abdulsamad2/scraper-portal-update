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

export const TYPE_ORDER = ['Standard', 'Resale (fan)', 'Resale (broker)', 'Removed from our CSV before it sold', 'Not recorded'];
/**
 * The ticket type of the listing an order sold from. An order SeatScouts does not tie to a CSV listing gets its own
 * group: we list through the CSV only, so it most likely sold from a listing we had already taken out of the CSV
 * and the portal, while it was still live in SeatScouts or on the marketplace (owner's reading, 2026-11-30).
 */
export function ticketType(o: InvOrder): string {
  if (o.from_csv === false) return 'Removed from our CSV before it sold';
  return typeFromTags(o.inventory_tags) ?? typeFromTags(o.origin?.ticketType) ?? typeFromTags(o.check?.ticketType) ?? 'Not recorded';
}

export type ChangeKey = 'drop_new' | 'drop_cut' | 'drop_undercut' | 'drop_back' | 'cut' | 'raise' | 'seats' | 'day' | 'week' | 'old';
type Tone = 'sky' | 'amber' | 'rose' | 'violet' | 'slate' | 'teal';
/** How a listing came to be on sale as it was when it sold. The first four came in through the drop hold. */
export type Family = 'drop' | 'changed' | 'unchanged';
/** The three ways a listing comes to be on sale as it was when it sold, said the way an owner would say it. */
export const FAMILIES: Array<{ key: Family; label: string; what: string }> = [
  { key: 'drop', label: 'Came in through a drop', what: 'New seats, or a much lower price, appeared on Ticketmaster. We held it back for the hold time, then put it on sale.' },
  { key: 'changed', label: 'Changed while on sale', what: 'A listing already on sale had a smaller price or seat change, and stayed on sale.' },
  { key: 'unchanged', label: 'Sat unchanged', what: 'The listing had not changed since we first put it on sale.' },
];
export const CHANGES: Array<{ key: ChangeKey; label: string; tone: Tone; drop?: boolean; family: Family; what: string }> = [
  { key: 'drop_new', label: 'Drop: new seats', tone: 'sky', drop: true, family: 'drop', what: 'Seats that were not on sale before appeared.' },
  { key: 'drop_cut', label: 'Drop: price cut', tone: 'amber', drop: true, family: 'drop', what: 'The price fell sharply between two checks.' },
  { key: 'drop_undercut', label: 'Drop: undercut its section', tone: 'rose', drop: true, family: 'drop', what: 'It came in far cheaper than anything else in its section.' },
  { key: 'drop_back', label: 'Drop: seats came back', tone: 'sky', drop: true, family: 'drop', what: 'Seats that had gone came back on sale.' },
  { key: 'cut', label: 'Price cut, not held', tone: 'amber', family: 'changed', what: 'A smaller price cut, too small to be held.' },
  { key: 'raise', label: 'Price raised', tone: 'violet', family: 'changed', what: 'The price went up.' },
  { key: 'seats', label: 'Seats changed', tone: 'slate', family: 'changed', what: 'The seats or quantity changed at about the same price.' },
  { key: 'day', label: 'No change, under 1 day', tone: 'teal', family: 'unchanged', what: 'Listed less than a day before it sold.' },
  { key: 'week', label: 'No change, 1–7 days', tone: 'teal', family: 'unchanged', what: 'Listed one to seven days before it sold.' },
  { key: 'old', label: 'No change, over 7 days', tone: 'teal', family: 'unchanged', what: 'Listed more than a week before it sold.' },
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
  if (o.from_csv === false) return 'No, already removed';
  if (o.origin?.found && o.origin.pulledMin != null) return `Pulled ${minutesText(o.origin.pulledMin)} before the sale`;
  return 'Yes';
}
/** Were the seats still in our portal when the order arrived? */
export function inPortal(o: InvOrder): string {
  const p = o.check?.portal;
  return p === 'listed' ? 'Yes, still listed' : p === 'gone' ? 'No, seats gone' : p === 'no_event' ? 'Event not in portal' : 'Not recorded';
}
/** Did SeatScouts have the listing? Recorded on arrival; for older orders the NLA reason sometimes says. A listing we had removed that still sold was, by that fact, still live there. */
export function inSync(o: InvOrder): string {
  if (o.from_csv === false) return 'Most likely still live there';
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

export interface Finding { tone: 'good' | 'warn' | 'info'; text: string }
/** "3h 30m" said for a sentence: minutes, hours or days. */
const spoken = (m: number) => (m < 60 ? `${Math.round(m)} minutes` : m < 1440 ? `${(m / 60).toFixed(1)} hours` : `${(m / 1440).toFixed(1)} days`);

/**
 * The short answer, for someone who will read nothing else: which inventory brings the orders, how fast drops
 * sell, which ticket type sells, and where the NLAs come from. Each line is left out when there are too few
 * orders behind it to be worth saying.
 */
export function orderFindings(orders: InvOrder[]): Finding[] {
  const out: Finding[] = [];
  const linked = orders.filter((o) => lastChange(o));
  const familyOf = (o: InvOrder) => CHANGES.find((c) => c.key === lastChange(o))!.family;
  const nlaAll = orders.filter((o) => o.status === 'rejected').length;
  const overall = orders.length ? nlaAll / orders.length : 0;
  const pctOf = (a: number, b: number) => `${Math.round((a / b) * 100)}%`;

  if (linked.length >= 20) {
    const fam = FAMILIES.map((f) => ({ ...f, orders: linked.filter((o) => familyOf(o) === f.key) })).sort((a, b) => b.orders.length - a.orders.length);
    out.push({ tone: 'info', text: `Most orders come from listings that ${fam[0].key === 'drop' ? 'came in through a drop' : fam[0].key === 'changed' ? 'changed while on sale' : 'sat unchanged'}: ${fam[0].orders.length} of ${linked.length} linked orders (${pctOf(fam[0].orders.length, linked.length)}).` });
    const drops = fam.find((f) => f.key === 'drop')!.orders, still = fam.find((f) => f.key === 'unchanged')!.orders;
    const dropAfter = median(drops.map(soldAfter).filter((n): n is number => n != null)), stillAfter = median(still.map(soldAfter).filter((n): n is number => n != null));
    if (drops.length >= 5) {
      out.push({ tone: 'good', text: `Drops bring ${pctOf(drops.length, linked.length)} of orders (${drops.length} of ${linked.length})${dropAfter != null ? ` and sell fast: half of them within ${spoken(dropAfter)} of going on sale${stillAfter != null && stillAfter > dropAfter ? `, against ${spoken(stillAfter)} for listings that sat unchanged` : ''}` : ''}.` });
    }
  }

  const typed = countBy(orders, ticketType).filter((g) => g.key.startsWith('Standard') || g.key.startsWith('Resale'));
  const typedTotal = typed.reduce((a, g) => a + g.orders, 0);
  if (typedTotal >= 20) out.push({ tone: 'info', text: `${typed[0].label} tickets bring the most orders where the type is known: ${typed[0].orders} of ${typedTotal} (${pctOf(typed[0].orders, typedTotal)}).` });

  // The clearest NLA source: a group with enough orders whose NLA rate is at least twice the overall rate
  const groups = [...countBy(orders, ticketType), ...changeGroups(linked)].filter((g) => g.orders >= 10 && g.nla >= 3 && g.nla / g.orders >= overall * 2);
  const worst = groups.sort((a, b) => b.nla - a.nla)[0];
  if (worst) {
    const what = /^Removed/.test(worst.label) ? 'listings we had already removed from our CSV' : `${worst.label} listings`;
    out.push({ tone: 'warn', text: `The clearest source of NLA: ${what}. ${worst.nla} of ${worst.orders} of those orders could not be filled (${((worst.nla / worst.orders) * 100).toFixed(1)}%), against ${(overall * 100).toFixed(1)}% for all orders.` });
  } else if (orders.length >= 50) {
    out.push({ tone: nlaAll ? 'info' : 'good', text: nlaAll ? `${nlaAll} of ${orders.length} orders could not be filled (${(overall * 100).toFixed(1)}%). No one kind of inventory stands out as the cause.` : `None of the ${orders.length} orders in this period ended as NLA.` });
  }
  const linkedNla = linked.filter((o) => o.status === 'rejected').length;
  if (linked.length >= 20 && linkedNla === 0 && nlaAll > 0) out.push({ tone: 'good', text: `None of the ${linked.length} orders linked to a listing ended as NLA. Every NLA in this period is on an order with no listing data.` });
  return out;
}

/**
 * What most likely went wrong on an NLA order, in the order's own facts: a short cause used to count them, and one
 * sentence that says it. Read from what was recorded when the order arrived; an order from before recording began
 * says so rather than guessing.
 */
export function nlaCause(o: InvOrder): { cause: string; text: string } {
  if (o.from_csv === false) {
    return { cause: 'Already removed from our CSV', text: 'We had already taken this listing out of our CSV and the portal, but a marketplace still showed it and sold it.' };
  }
  if (o.origin?.found && o.origin.pulledMin != null) {
    return { cause: 'Pulled from the CSV just before it sold', text: `We pulled this listing from the CSV ${minutesText(o.origin.pulledMin)} before it sold. The marketplace had not taken it down yet.` };
  }
  const p = o.check?.portal;
  if (p === 'gone') return { cause: 'Seats gone from Ticketmaster', text: 'The listing was in our CSV, but the seats were no longer on Ticketmaster when the order arrived.' };
  if (p === 'no_event') return { cause: 'Event no longer in the portal', text: 'The event had been removed from the portal by the time the order arrived.' };
  if (p === 'listed') return { cause: 'Seats still listed, but could not be bought', text: 'The seats were still listed in our portal when the order arrived, so the listing was live. They could not be bought for another reason.' };
  if (o.origin?.found) return { cause: 'In our CSV; seats not checked', text: 'The listing was in our CSV when it sold. Whether the seats were still on Ticketmaster was not recorded for this order.' };
  return { cause: 'No listing data', text: 'This order came in before listing data was recorded, so we cannot say where the listing was when it sold.' };
}

/** Each cause in general terms, for the summary above the list. Keys are nlaCause's causes. */
export const NLA_CAUSE_WHAT: Record<string, string> = {
  'Already removed from our CSV': 'We had already taken the listing out of our CSV and the portal, but a marketplace still showed it and sold it. The fix is on the marketplace side: listings are not coming down fast enough.',
  'Pulled from the CSV just before it sold': 'We removed the listing minutes before the sale, and the marketplace had not caught up.',
  'Seats gone from Ticketmaster': 'The listing was still in our CSV, but the seats had already gone from Ticketmaster. Someone else bought them first.',
  'Event no longer in the portal': 'The event was removed from the portal while its listings were still live on a marketplace.',
  'Seats still listed, but could not be bought': 'The seats were still on Ticketmaster when the order arrived. The purchase failed for another reason, such as price or account.',
  'In our CSV; seats not checked': 'The listing was in our CSV when it sold. Whether the seats were still on Ticketmaster was not recorded.',
  'No listing data': 'These orders came in before listing data was recorded, so where the listing was cannot be known.',
};
