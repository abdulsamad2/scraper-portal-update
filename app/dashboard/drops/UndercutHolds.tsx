import Link from 'next/link';
import { ChevronLeft, ChevronRight, TrendingDown } from 'lucide-react';
import dbConnect from '@/lib/dbConnect';
import { DropJoin } from '@/models/dropJoinModel';
import { getHoldMinutes } from '@/lib/drops';
import { UNDERCUT_PCT } from '@/lib/dropHold';

/**
 * Listings held because they came in far cheaper than the rest of their section. The tracker's drop list above
 * shows only what the tracker logged (new seats, price cuts); these are found by the portal when it builds the
 * CSV, and most never appear there, so this is where they can be seen. Read from the hold log (lib/dropJoins).
 */

const HOURS = 24, PER_PAGE = 25;
const num = (n: number) => n.toLocaleString('en-US');
const clock = (d?: Date | string | null) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '—');
const type = (tags?: string | null) => (/broker/i.test(tags ?? '') ? ['Resale broker', 'bg-red-50 text-red-700 ring-red-200'] : /resale|fan/i.test(tags ?? '') ? ['Resale fan', 'bg-amber-50 text-amber-800 ring-amber-200'] : /standard/i.test(tags ?? '') ? ['Standard', 'bg-blue-50 text-blue-700 ring-blue-200'] : ['Type not recorded', 'bg-slate-100 text-slate-600 ring-slate-200']);

interface Hold { _id: unknown; inventoryId: number; event_name?: string; event_date?: string; section?: string; row?: string; seats?: string; quantity?: number; cutPct?: number | null; heldAt: Date; heldPrice?: number; joinedAt?: Date | null; joinedPrice?: number; tags?: string }

export default async function UndercutHolds({ page, status, href }: { page: number; status: string; href: (patch: { upage?: string; ustatus?: string }) => string }) {
  await dbConnect();
  const since = new Date(Date.now() - HOURS * 3_600_000);
  const holdMin = await getHoldMinutes();
  // Not shipped well after its hold ended: the seats went before it could be listed
  const lostBefore = new Date(Date.now() - (holdMin * 2 + 30) * 60_000);
  const base = { reason: 'undercut', heldAt: { $gte: since } };
  const filter = status === 'held' ? { ...base, joinedAt: null, heldAt: { $gte: lostBefore > since ? lostBefore : since } }
    : status === 'sale' ? { ...base, joinedAt: { $ne: null } }
    : status === 'gone' ? { ...base, joinedAt: null, heldAt: { $gte: since, $lt: lostBefore } } : base;
  const [total, onSale, waiting, shown, rows] = await Promise.all([
    DropJoin.countDocuments(base),
    DropJoin.countDocuments({ ...base, joinedAt: { $ne: null } }),
    DropJoin.countDocuments({ ...base, joinedAt: null, heldAt: { $gte: lostBefore > since ? lostBefore : since } }),
    DropJoin.countDocuments(filter),
    DropJoin.find(filter).sort({ heldAt: -1 }).skip((page - 1) * PER_PAGE).limit(PER_PAGE).lean() as unknown as Promise<Hold[]>,
  ]);
  const gone = Math.max(0, total - onSale - waiting);
  const pages = Math.max(1, Math.ceil(shown / PER_PAGE));
  const tabs: Array<[string, string, number]> = [['', 'All', total], ['held', 'Being held', waiting], ['sale', 'Went on sale', onSale], ['gone', 'Gone during the hold', gone]];
  const link = 'px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300';

  return (
    <section aria-label="Listings priced under their section" className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3 px-5 py-4 border-b border-slate-100">
        <div className="flex items-start gap-3">
          <span className="w-9 h-9 rounded-lg bg-rose-50 flex items-center justify-center shrink-0"><TrendingDown className="w-5 h-5 text-rose-600" aria-hidden /></span>
          <div>
            <h2 className="text-sm font-semibold text-slate-800">Priced under its section, last {HOURS} hours</h2>
            <p className="text-xs text-slate-500 mt-0.5 max-w-3xl">
              A new listing at least {UNDERCUT_PCT}% cheaper than the cheapest settled listing in its section. The portal holds it like a drop for {holdMin} minutes, then puts it on sale if the seats are still there. The portal finds these when it builds the CSV; the other filters show what the tracker logged, so most of these appear only here.
            </p>
          </div>
        </div>
        <nav aria-label="Status" className="flex rounded-lg overflow-hidden border border-slate-200">
          {tabs.map(([k, label, n]) => (
            <Link key={k} href={`${href({ ustatus: k || undefined, upage: undefined })}#drop-list`} aria-current={status === k ? 'true' : undefined}
              className={`px-3 py-2 text-sm whitespace-nowrap ${status === k ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{label} <span className={status === k ? 'text-slate-300' : 'text-slate-400'}>{num(n)}</span></Link>
          ))}
        </nav>
      </div>

      {rows.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-slate-500">{total === 0 ? `No listing was held as an undercut in the last ${HOURS} hours.` : 'None in this group.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[60rem] text-sm">
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th scope="col" className="px-5 py-2 font-medium">Event</th>
                <th scope="col" className="px-3 py-2 font-medium">Seats</th>
                <th scope="col" className="px-3 py-2 font-medium">Ticket type</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Price</th>
                <th scope="col" className="px-3 py-2 text-right font-medium" title="How far under the cheapest settled listing in its section">Under its section</th>
                <th scope="col" className="px-3 py-2 font-medium">Held from</th>
                <th scope="col" className="px-5 py-2 font-medium">What happened</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((h) => {
                const [label, cls] = type(h.tags);
                const lost = !h.joinedAt && new Date(h.heldAt) < lostBefore;
                return (
                  <tr key={String(h._id)}>
                    <td className="max-w-[22rem] px-5 py-2.5">
                      <p className="truncate font-medium text-slate-900">{h.event_name || 'Event'}</p>
                      <p className="text-xs text-slate-500">{h.event_date ? new Date(h.event_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''}</p>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">Section {h.section}, row {h.row}<span className="block text-xs text-slate-500">{h.quantity ?? 0} {h.quantity === 1 ? 'seat' : 'seats'}{h.seats ? `: ${h.seats.split(',').slice(0, 6).join(', ')}${h.seats.split(',').length > 6 ? '…' : ''}` : ''}</span></td>
                    <td className="px-3 py-2.5"><span className={`rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${cls}`}>{label}</span></td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-800">{h.heldPrice != null ? `$${h.heldPrice.toFixed(2)}` : '—'}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-rose-700">{h.cutPct ? `${h.cutPct}%` : '—'}</td>
                    <td className="px-3 py-2.5 text-slate-600 whitespace-nowrap">{clock(h.heldAt)}</td>
                    <td className="px-5 py-2.5">
                      {h.joinedAt ? (
                        <Link href={`/dashboard/drops/listing/${h.inventoryId}`} className="font-medium text-emerald-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 rounded">On sale since {clock(h.joinedAt)}</Link>
                      ) : lost ? <span className="text-slate-500">Gone before the hold ended</span> : <span className="font-medium text-amber-700">Being held</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <div className="flex items-center justify-between gap-4 border-t border-slate-100 px-5 py-3">
          <p className="text-sm text-slate-500">Showing <span className="font-medium text-slate-700">{num((page - 1) * PER_PAGE + 1)}</span>–<span className="font-medium text-slate-700">{num(Math.min(page * PER_PAGE, shown))}</span> of <span className="font-medium text-slate-700">{num(shown)}</span></p>
          <div className="flex items-center gap-2 text-sm">
            {page > 1 ? <Link href={`${href({ upage: String(page - 1) })}#drop-list`} aria-label="Previous page" className={link}><ChevronLeft className="w-4 h-4" aria-hidden /></Link> : <span className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-300"><ChevronLeft className="w-4 h-4" aria-hidden /></span>}
            <span className="text-slate-600">Page {num(page)} of {num(pages)}</span>
            {page < pages ? <Link href={`${href({ upage: String(page + 1) })}#drop-list`} aria-label="Next page" className={link}><ChevronRight className="w-4 h-4" aria-hidden /></Link> : <span className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-300"><ChevronRight className="w-4 h-4" aria-hidden /></span>}
          </div>
        </div>
      )}
    </section>
  );
}
