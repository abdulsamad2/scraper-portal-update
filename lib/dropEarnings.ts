/**
 * What the drop numbers say, in sentences an owner can act on. Pure: the Drops page hands over the per-kind and
 * per-ticket-type counts it has already loaded, this picks out what stands out. A finding is only stated when
 * there are enough orders behind it to mean something.
 */

export interface KindRow { label: string; held: number; joined: number; orders: number; revenue: number; soldAfter?: number | null; nla: number }
export interface TypeRow { label: string; orders: number; revenue: number; nla: number; joined?: number }
export interface Finding { tone: 'good' | 'warn' | 'info'; text: string }

const MIN_ORDERS = 5;
/** The most findings shown at once: past this a list stops being read. */
export const MAX_FINDINGS = 6;
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const time = (m: number) => (m < 60 ? `${Math.round(m)} minutes` : m < 1440 ? `${(m / 60).toFixed(1)} hours` : `${(m / 1440).toFixed(1)} days`);
/** Orders per 1,000 listings that went on sale: how well a kind of drop converts. */
export const perThousand = (orders: number, joined: number) => (joined > 0 ? (orders / joined) * 1000 : 0);

/** What a closer look at the same week adds: how the drops compare with ordinary listings, how soon they sell, which price sells, and listings held over and over. */
export interface DropExtras {
  /** Orders per 1,000 ordinary listings (not a drop) over the same days. */
  baseline?: number | null;
  /** Of the drop orders with a known time on sale, how many came within six hours. */
  quick?: { within: number; of: number };
  /** Drops listed under `under` dollars a ticket: their share of what went on sale, and of the orders. */
  cheap?: { under: number; listed: number; listedAll: number; orders: number; ordersAll: number };
  /** Listings held three or more times in the period, and the most times any one was held. */
  repeats?: { listings: number; most: number };
  /** The event with the most orders from drops. */
  topEvent?: { name: string; orders: number };
}

export function dropFindings(kinds: KindRow[], types: TypeRow[], lift: { orders: number; sales: number; extra: number; keepPct: number }, more: DropExtras = {}): Finding[] {
  // Each finding carries its rank: the page shows the most useful few, not everything that could be said
  const ranked: Array<[number, Finding]> = [];
  const out = { push: (f: Finding, rank = 50) => { ranked.push([rank, f]); } };
  const allOrders = kinds.reduce((a, k) => a + k.orders, 0), allJoined = kinds.reduce((a, k) => a + k.joined, 0);

  // Is a drop worth more than an ordinary listing? The one number that gives "per 1,000" a meaning
  if (more.baseline && more.baseline > 0 && allOrders >= MIN_ORDERS && allJoined > 0) {
    const times = perThousand(allOrders, allJoined) / more.baseline;
    if (times >= 2) out.push({ tone: 'good', text: `A drop is about ${Math.round(times)} times as likely to sell as an ordinary listing: ${perThousand(allOrders, allJoined).toFixed(1)} orders for every 1,000 that go on sale, against ${more.baseline.toFixed(1)} for listings that were not a drop.` }, 1);
  }

  // One event behind most of the orders: the rest of this panel then mostly describes that event
  if (more.topEvent && allOrders >= 10 && more.topEvent.orders / allOrders >= 0.4) {
    out.push({ tone: 'warn', text: `${more.topEvent.orders} of the ${allOrders} orders came from one event, ${more.topEvent.name}. Read the figures here as mostly that event until more weeks are in.` }, 2);
  }

  // Drops sell at once or hardly at all
  let saidQuick = false;
  if (more.quick && more.quick.of >= 10 && more.quick.within / more.quick.of >= 0.7) {
    out.push({ tone: 'info', text: `A drop sells in its first hours or hardly at all: ${more.quick.within} of ${more.quick.of} orders came within 6 hours of going on sale. After a day it is an ordinary listing, so alerts and price changes matter in those first hours.` }, 3);
    saidQuick = true;
  }

  // The price that sells
  const c = more.cheap;
  if (c && c.ordersAll >= 10 && c.listedAll > 0) {
    const listedShare = c.listed / c.listedAll, orderShare = c.orders / c.ordersAll;
    if (orderShare >= 0.6 && orderShare >= listedShare * 1.3) {
      out.push({ tone: 'info', text: `Cheaper drops are the ones that sell: ${c.orders} of ${c.ordersAll} orders came from drops listed under $${c.under} a ticket, which are ${Math.round(listedShare * 100)}% of what went on sale.` }, 4);
    }
  }

  // The same listing held again and again spends much of its day off sale
  if (more.repeats && more.repeats.listings >= 20) {
    out.push({ tone: 'warn', text: `${more.repeats.listings.toLocaleString('en-US')} seat blocks were held three or more times this week, one of them ${more.repeats.most} times. Their price moves a little on each scrape and every move restarts the hold, so they spend much of the day off sale.` }, 8);
  }

  const sold = kinds.filter((k) => k.orders >= MIN_ORDERS);
  const orders = kinds.reduce((a, k) => a + k.orders, 0);

  // Where the money is: the kind that converts best, when it clearly beats the rest
  const byRate = [...sold].sort((a, b) => perThousand(b.orders, b.joined) - perThousand(a.orders, a.joined));
  if (byRate.length >= 2 && perThousand(byRate[0].orders, byRate[0].joined) >= perThousand(byRate[1].orders, byRate[1].joined) * 1.5) {
    out.push({ tone: 'good', text: `${byRate[0].label} drops sell best: ${perThousand(byRate[0].orders, byRate[0].joined).toFixed(1)} orders for every 1,000 that go on sale, against ${perThousand(byRate[1].orders, byRate[1].joined).toFixed(1)} for ${byRate[1].label.toLowerCase()}. Watch areas on these pay off first.` }, 5);
  }

  // Speed: a kind that sells within the hour is a candidate for a shorter hold or a higher price
  const fast = sold.filter((k) => k.soldAfter != null).sort((a, b) => a.soldAfter! - b.soldAfter!)[0];
  if (fast && fast.soldAfter! <= 120 && !saidQuick) {
    out.push({ tone: 'info', text: `${fast.label} drops sell fastest: half their orders come within ${time(fast.soldAfter!)} of joining the CSV. Selling that quickly usually means the price could be higher.` }, 9);
  }

  // Margin left on the table, or confirmation the lift is on
  if (lift.orders >= MIN_ORDERS) {
    const said = (lift.keepPct > 0
      ? { tone: 'good', text: `Keeping ${lift.keepPct}% of each cut is on: price-cut and undercut drops brought ${lift.orders} orders worth ${money(lift.sales)}.` }
      : { tone: 'warn', text: `Price-cut and undercut drops brought ${lift.orders} orders worth ${money(lift.sales)} at the plain markup. Keeping 25% of each cut would have brought about ${money(lift.extra)} more, nearly all of it profit. It is off: turn it on under Hold and price-cut settings.` }) as Finding;
    out.push(said, lift.keepPct > 0 ? 10 : 6);
  }

  const top = [...types].sort((a, b) => b.orders - a.orders)[0];
  // Ticket types that go on sale in bulk and almost never sell
  const dead = types.filter((t) => (t.joined ?? 0) >= 1000 && perThousand(t.orders, t.joined!) < 0.3);
  const rarely = !!(top && dead.length && perThousand(top.orders, top.joined ?? 0) >= 1);
  if (rarely && top) {
    const listed = dead.reduce((a, t) => a + (t.joined ?? 0), 0), got = dead.reduce((a, t) => a + t.orders, 0);
    out.push({ tone: 'warn', text: `${dead.map((t) => t.label).join(' and ')} drops rarely sell: ${listed.toLocaleString('en-US')} went on sale and brought ${got} ${got === 1 ? 'order' : 'orders'}. Watch areas and price changes are better spent on ${top.label} drops.` }, 7);
  }

  // Which ticket type the drop orders come from, when one dominates
  if (!rarely && top && orders >= MIN_ORDERS && top.orders / orders >= 0.7) {
    out.push({ tone: 'info', text: `${top.label} tickets bring ${Math.round((top.orders / orders) * 100)}% of the orders that come from drops (${top.orders} of ${orders}).` }, 7);
  }

  // Drops lost during the hold: seats that were gone before they could be listed
  const lost = kinds.filter((k) => k.held >= 200 && k.joined / k.held < 0.75).sort((a, b) => a.joined / a.held - b.joined / b.held)[0];
  if (lost) {
    out.push({ tone: 'info', text: `${Math.round((1 - lost.joined / lost.held) * 100)}% of ${lost.label.toLowerCase()} drops were gone before the hold ended. That is the hold doing its job: those would have been orders we could not fill.` }, 11);
  }

  const nla = kinds.reduce((a, k) => a + k.nla, 0);
  if (orders >= MIN_ORDERS && nla > 0) out.push({ tone: 'warn', text: `${nla} of ${orders} orders from drops ended as NLA (${((nla / orders) * 100).toFixed(1)}%). If that climbs, lengthen the hold.` }, 0);
  return ranked.sort((a, b) => a[0] - b[0]).slice(0, MAX_FINDINGS).map(([, f]) => f);
}
