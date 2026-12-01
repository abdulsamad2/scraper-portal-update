import Link from 'next/link';
import { TrendingUp } from 'lucide-react';
import dbConnect from '@/lib/dbConnect';
import { DropJoin } from '@/models/dropJoinModel';
import { DropSettings } from '@/models/dropSettingsModel';
import { loadNlaOrders, linkingSince } from '@/lib/nlaData';
import { changeGroups, countBy, cutDepth, lastChange, soldAfter, ticketType, TYPE_ORDER, type ChangeKey } from '@/lib/inventoryOutcomes';
import { ConsecutiveGroup } from '@/models/seatModel';
import { getHoldMinutes } from '@/lib/drops';
import { minutesText } from '@/lib/orderOriginRules';
import { keepFactor } from '@/lib/cutKeep';
import { dropFindings, perThousand } from '@/lib/dropEarnings';
import { UNDERCUT_PCT } from '@/lib/dropHold';

/**
 * What held drops earned over the last 7 days: by kind of drop and by ticket type, how many were held, how many
 * were still there when the hold ended and went on sale, and the orders, sales and NLAs that came from them, with
 * what stands out said in words. Orders are tied to a drop by the listing they sold from (lib/orderOrigin), so
 * this fills in from the day listings began to be recorded.
 */

const DAYS = 7;
/** A drop listed under this many dollars a ticket counts as a cheap one. */
const CHEAP = 150;
/** Fewer orders than this behind a row: its rates are shown in grey, as rough figures. */
const FEW = 10;
// Price cut and undercut are both a lower price; they differ in what the price is lower than.
const KINDS: Array<{ reason: string; key: ChangeKey; label: string; what: string }> = [
  { reason: 'new_seats', key: 'drop_new', label: 'New seats', what: 'Seats that were not on Ticketmaster before.' },
  { reason: 'price_cut', key: 'drop_cut', label: 'Price cut on the same seats', what: 'Seats we already listed, now cheaper than their own earlier price.' },
  { reason: 'undercut', key: 'drop_undercut', label: 'Priced under its section', what: `A new listing at least ${UNDERCUT_PCT}% cheaper than the cheapest other listing in its section. It has no earlier price of its own.` },
  { reason: 'returned', key: 'drop_back', label: 'Seats came back', what: 'Seats that left Ticketmaster and then reappeared.' },
];
const num = (n: number) => n.toLocaleString('en-US');
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const rough = (orders: number) => (orders < FEW ? 'text-slate-400' : 'text-slate-600');
const TONE = { good: 'bg-emerald-500', warn: 'bg-amber-500', info: 'bg-sky-500' };
const TYPE_TAG: Record<string, string> = { Standard: 'bg-blue-100 text-blue-800', 'Resale (fan)': 'bg-amber-100 text-amber-800', 'Resale (broker)': 'bg-red-100 text-red-700' };

export default async function JoinedDrops() {
  const from = Date.now() - DAYS * 86_400_000;
  await dbConnect();
  const tag = (re: RegExp) => ({ $regexMatch: { input: { $ifNull: ['$tags', ''] }, regex: re } });
  // A hold is still running while its seats may yet be listed: not counted as lost
  const runningSince = new Date(Date.now() - ((await getHoldMinutes()) * 2 + 30) * 60_000);
  const [held, orders, settings, liveListings] = await Promise.all([
    // Counted by seat block (event, section, row, seats), not by hold: a block whose price moves is held again on
    // every scrape, and counting each hold made a kind look bigger and its orders per 1,000 smaller than they are.
    DropJoin.aggregate([
      { $match: { heldAt: { $gte: new Date(from) } } },
      { $group: {
        _id: { reason: '$reason', m: '$mapping_id', s: '$section', r: '$row', t: '$seats', type: { $switch: { branches: [
          { case: tag(/broker/i), then: 'Resale (broker)' }, { case: tag(/resale|fan/i), then: 'Resale (fan)' }, { case: tag(/standard/i), then: 'Standard' },
        ], default: 'Not recorded' } } },
        holds: { $sum: 1 }, joined: { $max: { $cond: [{ $ne: ['$joinedAt', null] }, 1, 0] } }, last: { $max: '$heldAt' },
        price: { $max: { $ifNull: ['$joinedPrice', '$heldPrice'] } },
      } },
      { $group: {
        _id: { reason: '$_id.reason', type: '$_id.type' },
        held: { $sum: 1 }, joined: { $sum: '$joined' },
        running: { $sum: { $cond: [{ $and: [{ $eq: ['$joined', 0] }, { $gte: ['$last', runningSince] }] }, 1, 0] } },
        repeats: { $sum: { $cond: [{ $gte: ['$holds', 3] }, 1, 0] } }, most: { $max: '$holds' },
        cheap: { $sum: { $cond: [{ $and: [{ $eq: ['$joined', 1] }, { $lt: ['$price', CHEAP] }] }, 1, 0] } },
      } },
    ]).allowDiskUse(true) as Promise<Array<{ _id: { reason: string; type: string }; held: number; joined: number; running: number; repeats: number; most: number; cheap: number }>>,
    loadNlaOrders({ from, to: Infinity }),
    DropSettings.findOne({ key: 'singleton' }, { cutKeepPct: 1 }).lean() as unknown as Promise<{ cutKeepPct?: number } | null>,
    ConsecutiveGroup.estimatedDocumentCount().catch(() => 0) as Promise<number>,
  ]);
  const since = await linkingSince();
  const sum = (rows: typeof held, f: 'held' | 'joined' | 'running' | 'repeats' | 'cheap') => rows.reduce((a, r) => a + r[f], 0);
  const linked = orders.filter((o) => lastChange(o));
  const dropKeys = new Set<string>(KINDS.map((k) => k.key));
  const dropOrders = linked.filter((o) => dropKeys.has(lastChange(o)!));
  const groups = new Map(changeGroups(linked).map((g) => [g.key, g]));
  const kinds = KINDS.map((k) => {
    const mine = held.filter((h) => h._id.reason === k.reason), g = groups.get(k.key);
    return { ...k, held: sum(mine, 'held'), done: sum(mine, 'held') - sum(mine, 'running'), joined: sum(mine, 'joined'), orders: g?.orders ?? 0, revenue: g?.revenue ?? 0, nla: g?.nla ?? 0, soldAfter: g?.soldAfter ?? null, cut: g?.cut ?? null };
  }).filter((r) => r.held > 0 || r.orders > 0);
  const typeOrders = new Map(countBy(dropOrders, ticketType, TYPE_ORDER).map((g) => [g.key, g]));
  const types = [...new Set([...held.map((h) => h._id.type), ...typeOrders.keys()])]
    .map((label) => { const mine = held.filter((h) => h._id.type === label), g = typeOrders.get(label); return { label, held: sum(mine, 'held'), done: sum(mine, 'held') - sum(mine, 'running'), joined: sum(mine, 'joined'), orders: g?.orders ?? 0, revenue: g?.revenue ?? 0, nla: g?.nla ?? 0 }; })
    .sort((a, b) => b.orders - a.orders || b.joined - a.joined);
  const total = dropOrders.length, sales = dropOrders.reduce((a, o) => a + (Number(o.total) || 0), 0);
  const keep = settings?.cutKeepPct ?? 0;
  // What the cut and undercut sales would have brought with a quarter of each cut kept
  const cutOrders = dropOrders.filter((o) => (lastChange(o) === 'drop_cut' || lastChange(o) === 'drop_undercut') && o.status !== 'rejected' && cutDepth(o));
  const cutSales = cutOrders.reduce((a, o) => a + (Number(o.total) || 0), 0);
  const extra = cutOrders.reduce((a, o) => a + (Number(o.total) || 0) * (keepFactor(cutDepth(o), 25) - 1), 0);
  const events = countBy(dropOrders, (o) => (o as { event_name?: string }).event_name || null).slice(0, 5);
  const SHORT: Record<string, string> = { new_seats: 'New seats', price_cut: 'Price cut', undercut: 'Under-its-section', returned: 'Seats came back' };
  // Ordinary listings over the same days: the orders linked to a listing that was not a drop, per 1,000 listings live now
  const plain = linked.length - dropOrders.length;
  const baseline = liveListings > 0 ? perThousand(plain, liveListings) : null;
  const timed = dropOrders.map((o) => soldAfter(o)).filter((m): m is number => m != null);
  const priceOf = (o: (typeof dropOrders)[number]) => Number((o as { origin?: { price?: number } }).origin?.price) || 0;
  const priced = dropOrders.filter((o) => priceOf(o) > 0);
  const findings = dropFindings(kinds.map((k) => ({ ...k, held: k.done, label: SHORT[k.reason] })), types, { orders: cutOrders.length, sales: cutSales, extra, keepPct: keep }, {
    baseline,
    quick: { within: timed.filter((m) => m <= 360).length, of: timed.length },
    cheap: { under: CHEAP, listed: sum(held, 'cheap'), listedAll: sum(held, 'joined'), orders: priced.filter((o) => priceOf(o) < CHEAP).length, ordersAll: priced.length },
    repeats: { listings: sum(held, 'repeats'), most: Math.max(0, ...held.map((h) => h.most)) },
    topEvent: events[0] ? { name: events[0].label, orders: events[0].orders } : undefined,
  });

  const th = 'px-3 py-2 text-right font-medium';
  const td = 'px-3 py-2.5 text-right tabular-nums';

  return (
    <section aria-label="What drops earned" className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4 border-b border-slate-100">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-lg bg-emerald-50 flex items-center justify-center shrink-0"><TrendingUp className="w-5 h-5 text-emerald-600" aria-hidden /></span>
          <div>
            <h2 className="text-sm font-semibold text-slate-800">What drops earned, last {DAYS} days</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Held drops that went on sale, and the orders that came from them.
              {since ? ` Orders have been tied to drops since ${new Date(since).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })}; earlier orders are not counted.` : ' No order is tied to a drop yet.'}
            </p>
          </div>
        </div>
        <dl className="flex gap-8">
          {[['Orders from drops', num(total)], ['Sales', money(sales)], ['Share of linked orders', pct(total, linked.length)]].map(([l, v]) => (
            <div key={l}><dt className="text-[11px] text-slate-500">{l}</dt><dd className="text-xl font-semibold tracking-tight text-slate-900 tabular-nums">{v}</dd></div>
          ))}
        </dl>
      </div>

      {kinds.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-slate-500">No drops were held in the last {DAYS} days.</p>
      ) : (
        <div className="grid xl:grid-cols-3 xl:divide-x divide-slate-100">
          <div className="xl:col-span-2 divide-y divide-slate-100">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem] text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th scope="col" className="px-5 py-2 font-medium">Kind of drop</th>
                    <th scope="col" className={th} title="Seat blocks held: one section, row and set of seats. A block held more than once in the week counts once.">Held</th>
                    <th scope="col" className={th} title="Still on Ticketmaster when the hold ended, so it joined the CSV. The share is of the holds that have ended.">Went on sale</th>
                    <th scope="col" className={th}>Orders</th>
                    <th scope="col" className={th} title="Orders for every 1,000 seat blocks that went on sale: how likely one is to sell">Orders per 1,000</th>
                    <th scope="col" className={th}>Sales</th>
                    <th scope="col" className={th} title="Middle value on the orders. For a price cut: how far below the seats' own earlier price. For priced under its section: how far below the section's cheapest other listing.">Typical cut</th>
                    <th scope="col" className={th} title="Middle value, counted from the moment the drop joined the CSV">Order came after</th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">NLA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {kinds.map((r) => (
                    <tr key={r.reason}>
                      <th scope="row" className="px-5 py-2.5 text-left font-medium text-slate-800">{r.label}<span className="block max-w-[26rem] text-xs font-normal text-slate-500">{r.what}</span></th>
                      <td className={`${td} text-slate-600`}>{num(r.held)}</td>
                      <td className={`${td} text-slate-600`}>{num(r.joined)} <span className="text-xs text-slate-400">{pct(r.joined, r.done)}</span></td>
                      <td className={`${td} font-semibold text-slate-900`}>{num(r.orders)}</td>
                      <td className={`${td} ${rough(r.orders)}`} title={r.orders < FEW ? `Only ${r.orders} orders: a rough figure` : undefined}>{r.joined ? perThousand(r.orders, r.joined).toFixed(1) : '—'}</td>
                      <td className={`${td} text-slate-700`}>{money(r.revenue)}</td>
                      <td className={`${td} ${rough(r.orders)}`}>{r.cut != null ? `${r.cut}%` : '—'}</td>
                      <td className={`${td} ${rough(r.orders)} whitespace-nowrap`}>{r.soldAfter != null ? minutesText(r.soldAfter) : '—'}</td>
                      <td className={`px-5 py-2.5 text-right tabular-nums ${r.nla ? 'font-semibold text-rose-600' : 'text-slate-300'}`}>{num(r.nla)}</td>
                    </tr>
                  ))}
                  {baseline != null && (
                    <tr className="bg-slate-50/60">
                      <th scope="row" className="px-5 py-2.5 text-left font-medium text-slate-600">For comparison: listings that were not a drop<span className="block max-w-[26rem] text-xs font-normal text-slate-500">Everything else on sale: {num(liveListings)} listings live now.</span></th>
                      <td className={`${td} text-slate-300`}>—</td>
                      <td className={`${td} text-slate-300`}>—</td>
                      <td className={`${td} font-semibold text-slate-700`}>{num(plain)}</td>
                      <td className={`${td} text-slate-600`}>{baseline.toFixed(1)}</td>
                      <td className={`${td} text-slate-300`}>—</td>
                      <td className={`${td} text-slate-300`}>—</td>
                      <td className={`${td} text-slate-300`}>—</td>
                      <td className="px-5 py-2.5 text-right text-slate-300">—</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem] text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th scope="col" className="px-5 py-2 font-medium">Ticket type of the drop</th>
                    <th scope="col" className={th}>Held</th>
                    <th scope="col" className={th}>Went on sale</th>
                    <th scope="col" className={th}>Orders</th>
                    <th scope="col" className={th}>Per 1,000</th>
                    <th scope="col" className={th}>Sales</th>
                    <th scope="col" className="px-5 py-2 text-right font-medium">NLA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {types.map((r) => (
                    <tr key={r.label}>
                      <th scope="row" className="px-5 py-2.5 text-left font-normal"><span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${TYPE_TAG[r.label] ?? 'bg-slate-100 text-slate-600'}`}>{r.label}</span></th>
                      <td className={`${td} text-slate-600`}>{num(r.held)}</td>
                      <td className={`${td} text-slate-600`}>{num(r.joined)} <span className="text-xs text-slate-400">{pct(r.joined, r.done)}</span></td>
                      <td className={`${td} font-semibold text-slate-900`}>{num(r.orders)}</td>
                      <td className={`${td} ${rough(r.orders)}`} title={r.orders < FEW ? `Only ${r.orders} orders: a rough figure` : undefined}>{r.joined ? perThousand(r.orders, r.joined).toFixed(1) : '—'}</td>
                      <td className={`${td} text-slate-700`}>{money(r.revenue)}</td>
                      <td className={`px-5 py-2.5 text-right tabular-nums ${r.nla ? 'font-semibold text-rose-600' : 'text-slate-300'}`}>{num(r.nla)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="divide-y divide-slate-100 border-t border-slate-100 xl:border-t-0">
            <div className="px-5 py-4">
              <h3 className="text-xs font-semibold text-slate-700">What this says</h3>
              {findings.length === 0 ? (
                <p className="mt-2 text-sm text-slate-500">Not enough orders from drops yet to say anything firm. This fills in as orders arrive.</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {findings.map((f) => (
                    <li key={f.text} className="flex gap-2.5 text-sm leading-relaxed text-slate-700">
                      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${TONE[f.tone]}`} aria-hidden />{f.text}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {events.length > 0 && (
              <div className="px-5 py-4">
                <h3 className="text-xs font-semibold text-slate-700">Events where drops sold</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {events.map((e) => (
                    <li key={e.key} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate text-slate-700">{e.label}</span>
                      <span className="shrink-0 tabular-nums text-slate-500">{num(e.orders)} {e.orders === 1 ? 'order' : 'orders'}, {money(e.revenue)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-slate-500">These are good events to add under Watch areas.</p>
              </div>
            )}
          </div>
        </div>
      )}

      <p className="border-t border-slate-100 px-5 py-2.5 text-xs text-slate-500">
        Counted by seat block, so seats held more than once count once. Figures in grey rest on fewer than {FEW} orders. Every order and the listing it sold from is in the <Link href="/dashboard/scorecard/orders?change=drops" className="font-medium text-purple-700 hover:underline">Scorecard</Link>.
      </p>
    </section>
  );
}
