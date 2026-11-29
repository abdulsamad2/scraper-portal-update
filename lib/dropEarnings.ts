/**
 * What the drop numbers say, in sentences an owner can act on. Pure: the Drops page hands over the per-kind and
 * per-ticket-type counts it has already loaded, this picks out what stands out. A finding is only stated when
 * there are enough orders behind it to mean something.
 */

export interface KindRow { label: string; held: number; joined: number; orders: number; revenue: number; soldAfter?: number | null; nla: number }
export interface TypeRow { label: string; orders: number; revenue: number; nla: number; joined?: number }
export interface Finding { tone: 'good' | 'warn' | 'info'; text: string }

const MIN_ORDERS = 5;
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const time = (m: number) => (m < 60 ? `${Math.round(m)} minutes` : m < 1440 ? `${(m / 60).toFixed(1)} hours` : `${(m / 1440).toFixed(1)} days`);
/** Orders per 1,000 listings that went on sale: how well a kind of drop converts. */
export const perThousand = (orders: number, joined: number) => (joined > 0 ? (orders / joined) * 1000 : 0);

export function dropFindings(kinds: KindRow[], types: TypeRow[], lift: { orders: number; sales: number; extra: number; keepPct: number }): Finding[] {
  const out: Finding[] = [];
  const sold = kinds.filter((k) => k.orders >= MIN_ORDERS);
  const orders = kinds.reduce((a, k) => a + k.orders, 0);

  // Where the money is: the kind that converts best, when it clearly beats the rest
  const byRate = [...sold].sort((a, b) => perThousand(b.orders, b.joined) - perThousand(a.orders, a.joined));
  if (byRate.length >= 2 && perThousand(byRate[0].orders, byRate[0].joined) >= perThousand(byRate[1].orders, byRate[1].joined) * 1.5) {
    out.push({ tone: 'good', text: `${byRate[0].label} drops sell best: ${perThousand(byRate[0].orders, byRate[0].joined).toFixed(1)} orders for every 1,000 that go on sale, against ${perThousand(byRate[1].orders, byRate[1].joined).toFixed(1)} for ${byRate[1].label.toLowerCase()}. Watch areas on these pay off first.` });
  }

  // Speed: a kind that sells within the hour is a candidate for a shorter hold or a higher price
  const fast = sold.filter((k) => k.soldAfter != null).sort((a, b) => a.soldAfter! - b.soldAfter!)[0];
  if (fast && fast.soldAfter! <= 120) {
    out.push({ tone: 'info', text: `${fast.label} drops sell fastest: half their orders come within ${time(fast.soldAfter!)} of joining the CSV. Selling that quickly usually means the price could be higher.` });
  }

  // Margin left on the table, or confirmation the lift is on
  if (lift.orders >= MIN_ORDERS) {
    out.push(lift.keepPct > 0
      ? { tone: 'good', text: `Keeping ${lift.keepPct}% of each cut is on: price-cut and undercut drops brought ${lift.orders} orders worth ${money(lift.sales)}.` }
      : { tone: 'warn', text: `Price-cut and undercut drops brought ${lift.orders} orders worth ${money(lift.sales)} at the plain markup. Keeping 25% of each cut would have brought about ${money(lift.extra)} more, nearly all of it profit. It is off: turn it on under Hold and price-cut settings.` });
  }

  // Which ticket type the drop orders come from, when one dominates
  const top = [...types].sort((a, b) => b.orders - a.orders)[0];
  if (top && orders >= MIN_ORDERS && top.orders / orders >= 0.7) {
    out.push({ tone: 'info', text: `${top.label} tickets bring ${Math.round((top.orders / orders) * 100)}% of the orders that come from drops (${top.orders} of ${orders}).` });
  }

  // Ticket types that go on sale in bulk and almost never sell
  const dead = types.filter((t) => (t.joined ?? 0) >= 1000 && perThousand(t.orders, t.joined!) < 0.3);
  if (top && dead.length && perThousand(top.orders, top.joined ?? 0) >= 1) {
    const listed = dead.reduce((a, t) => a + (t.joined ?? 0), 0), got = dead.reduce((a, t) => a + t.orders, 0);
    out.push({ tone: 'warn', text: `${dead.map((t) => t.label).join(' and ')} drops rarely sell: ${listed.toLocaleString('en-US')} went on sale and brought ${got} ${got === 1 ? 'order' : 'orders'}. Watch areas and price changes are better spent on ${top.label} drops.` });
  }

  // Drops lost during the hold: seats that were gone before they could be listed
  const lost = kinds.filter((k) => k.held >= 200 && k.joined / k.held < 0.75).sort((a, b) => a.joined / a.held - b.joined / b.held)[0];
  if (lost) {
    out.push({ tone: 'info', text: `${Math.round((1 - lost.joined / lost.held) * 100)}% of ${lost.label.toLowerCase()} drops were gone before the hold ended. That is the hold doing its job: those would have been orders we could not fill.` });
  }

  const nla = kinds.reduce((a, k) => a + k.nla, 0);
  if (orders >= MIN_ORDERS && nla > 0) out.push({ tone: 'warn', text: `${nla} of ${orders} orders from drops ended as NLA (${((nla / orders) * 100).toFixed(1)}%). If that climbs, lengthen the hold.` });
  return out;
}
