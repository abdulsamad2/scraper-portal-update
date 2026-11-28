/**
 * Model results in plain words. Pure: no imports, so the tests and the page share it.
 * An effect is a level compared with its feature's reference level, everything else held equal.
 */

export interface Effect { feature: string; level: string; reference: string; ratio: number; low: number; high: number; significant: boolean; n: number; events: number; exposure: number }

const MARKETS: Record<string, string> = {
  viagogo: 'StubHub / Viagogo', seatgeek: 'SeatGeek', gametime: 'Gametime', vividseats: 'Vivid Seats', go_tickets: 'GoTickets',
  tickpick: 'TickPick', automatiq_b2b: 'Automatiq B2B', ticket_network_spec: 'TicketNetwork', ticket_evo: 'Ticket Evolution',
};

/** A level as shown on the page. */
export function levelLabel(feature: string, level: string): string {
  if (feature === 'Marketplace') return MARKETS[level] ?? level;
  if (level === 'Other') return 'Other (small groups)';
  return level;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** How each feature names a group of orders ("orders on Gametime") or listings ("listings 1–3 days before the event"). */
const ORDER_PHRASE: Record<string, (l: string) => string> = {
  'Marketplace': (l) => `orders on ${l}`,
  'Tickets in the order': (l) => `orders of ${l}`,
  'Price per ticket': (l) => `orders at ${l.startsWith('Under') ? lower(l) : l} a ticket`,
  'Time before the event': (l) => `orders placed ${lower(l)} before the event`,
  'Kind of event': (l) => `orders for ${l === 'Concert or show' || l === 'Sports, other' || l === 'Other' ? lower(l) : l} events`,
  'Time of day (ET)': (l) => `orders placed in the ${lower(l).replace(/ \(.*\)/, '')}`,
  'What the seats did before the sale': (l) => ({
    'No drop seen': 'orders on seats with no drop seen before the sale',
    'New seats, under 1 hour before': 'orders on seats that appeared under an hour before the sale',
    'New seats, 1–48 hours before': 'orders on seats that appeared 1–48 hours before the sale',
    'Price cut in the 48 hours before': 'orders on seats price-cut in the 48 hours before the sale',
    'Seats vanished and came back': 'orders on seats that vanished and came back before the sale',
  } as Record<string, string>)[l] ?? `orders on seats: ${lower(l)}`,
};

/** Levels that only mark a stretch of time with no data, never a finding. */
const NOT_A_FINDING = new Set(['Other', 'unknown', 'Before drop history began']);
const LISTING_PHRASE: Record<string, (l: string) => string> = {
  'Days to the event': (l) => `listings ${lower(l)} before the event`,
  'Kind of event': (l) => `listings for ${l === 'Other' ? 'other' : l} events`,
  'Average listing price': (l) => `listings on events averaging ${l.startsWith('Under') ? lower(l) : l}`,
  'Ticket mix': (l) => `listings on ${lower(l)} events`,
  'Listings on the event': (l) => `listings on events with ${lower(l)} listings`,
};

const times = (r: number) => (r >= 10 ? r.toFixed(0) : r.toFixed(1));

/** "Orders on Gametime are 2.4× as likely to end as NLA as orders on StubHub / Viagogo." */
export function nlaSentence(e: Effect): string {
  const p = ORDER_PHRASE[e.feature] ?? ((l: string) => `${lower(e.feature)} ${l}`);
  const a = p(levelLabel(e.feature, e.level)), b = p(levelLabel(e.feature, e.reference));
  const cap = a.charAt(0).toUpperCase() + a.slice(1);
  return e.ratio >= 1
    ? `${cap} are ${times(e.ratio)}× as likely to end as NLA as ${b}.`
    : `${cap} are ${Math.round((1 - e.ratio) * 100)}% less likely to end as NLA than ${b}.`;
}

/** "Listings 1–3 days before the event sell 10.6× as fast as listings 7–30 days before the event." */
export function orderSentence(e: Effect): string {
  const p = LISTING_PHRASE[e.feature] ?? ((l: string) => `listings with ${lower(e.feature)} ${l}`);
  const a = p(levelLabel(e.feature, e.level)), b = p(levelLabel(e.feature, e.reference));
  const cap = a.charAt(0).toUpperCase() + a.slice(1);
  return e.ratio >= 1
    ? `${cap} sell ${times(e.ratio)}× as fast as ${b}.`
    : `${cap} sell ${Math.round((1 - e.ratio) * 100)}% slower than ${b}.`;
}

/**
 * The clearest effects first: significant ones, largest departure from 1 either way, at most `perFeature` from any
 * one feature so a single strong factor does not crowd out the rest. Tiny groups are left out.
 */
export function strongest(effects: Effect[], max = 5, minN = 30, perFeature = Infinity): Effect[] {
  const seen = new Map<string, number>();
  return effects
    .filter((e) => e.significant && e.n >= minN && !NOT_A_FINDING.has(e.level))
    .sort((a, b) => Math.abs(Math.log(b.ratio)) - Math.abs(Math.log(a.ratio)))
    .filter((e) => { const k = (seen.get(e.feature) ?? 0) + 1; seen.set(e.feature, k); return k <= perFeature; })
    .slice(0, max);
}

/** Effects grouped by feature, each feature's levels in a sensible order, for the chart. */
export function byFeature(effects: Effect[], minN = 20): Array<{ feature: string; reference: string; rows: Effect[] }> {
  const out = new Map<string, { feature: string; reference: string; rows: Effect[] }>();
  for (const e of effects) {
    if (e.n < minN || e.level === 'Before drop history began') continue;
    const g = out.get(e.feature) ?? out.set(e.feature, { feature: e.feature, reference: e.reference, rows: [] }).get(e.feature)!;
    g.rows.push(e);
  }
  for (const g of out.values()) g.rows.sort((a, b) => b.ratio - a.ratio);
  // The feature with the strongest clear effect first
  const power = (g: { rows: Effect[] }) => Math.max(0, ...g.rows.filter((r) => r.significant).map((r) => Math.abs(Math.log(r.ratio))));
  return [...out.values()].sort((a, b) => power(b) - power(a));
}

/**
 * The headline for "what the seats did before the sale", over the orders drop history covers: how many sold on seats
 * that dropped, were cut or vanished in the 48 hours before, and how often those ended as NLA against quiet seats.
 */
export function seatsSummary(seats: Array<{ level: string; orders: number; nla: number }>, coveredFrom: Date | null) {
  const quiet = seats.find((g) => g.level === 'No drop seen') ?? { orders: 0, nla: 0 };
  const active = seats.filter((g) => g.level !== 'No drop seen').reduce((a, g) => ({ orders: a.orders + g.orders, nla: a.nla + g.nla }), { orders: 0, nla: 0 });
  const orders = quiet.orders + active.orders, nla = quiet.nla + active.nla;
  const n = (x: number) => x.toLocaleString('en-US');
  const p = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0%');
  // Orders count from 48 hours after history began: before that "no drop" would only mean "not recorded yet"
  const since = coveredFrom ? new Date(coveredFrom.getTime() + 2 * 86_400_000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
  const headline = !orders ? null
    : active.orders === 0 ? `Since ${since}, no order was on seats that dropped, were cut or vanished in the 48 hours before the sale.`
      : active.nla === 0 ? `Since ${since}, ${n(active.orders)} of ${n(orders)} orders were on seats that dropped, were cut or vanished in the 48 hours before the sale, and none of them ended as NLA.${nla ? ` All ${nla} NLAs were on seats with no drop seen.` : ''}`
        : `Since ${since}, orders on seats that dropped, were cut or vanished in the 48 hours before the sale ended as NLA ${p(active.nla, active.orders)} of the time (${active.nla} of ${n(active.orders)}), against ${p(quiet.nla, quiet.orders)} on seats with no drop seen.`;
  return { headline, orders, nla, active, quiet };
}
