import Link from 'next/link';
import type { ListingRecord } from '@/lib/listingRecord';
import { minutesText, pctChange } from '@/lib/orderOriginRules';

/**
 * One block of seats on the page: its versions (each price update), the drop holds it came through, and the
 * orders on it. Server component; `highlight` marks the version an order sold on.
 */

const money = (n?: number | null) => (n == null ? '—' : `$${n.toFixed(2)}`);
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '—');
const REASON: Record<string, string> = { new_seats: 'New seats', price_cut: 'Price cut', returned: 'Came back after gone', undercut: 'Far under its section' };
const STATUS_CLS: Record<string, string> = { rejected: 'bg-rose-100 text-rose-800', delivered: 'bg-emerald-100 text-emerald-800', delivery_problem: 'bg-amber-100 text-amber-800' };
const TH = 'px-3 py-2 font-medium';
const card = 'bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm overflow-hidden';

export default function ListingRecordView({ record, highlight, orderHref = (id: string) => `/dashboard/scorecard/orders/${encodeURIComponent(id)}` }: {
  record: ListingRecord; highlight?: number | null; orderHref?: (orderId: string) => string;
}) {
  const ordersByVersion = new Map<string, typeof record.orders>();
  for (const o of record.orders) (ordersByVersion.get(String(o.custom_inventory_id)) ?? ordersByVersion.set(String(o.custom_inventory_id), []).get(String(o.custom_inventory_id))!).push(o);
  const listedOf = new Map(record.versions.map((v) => [String(v.inventoryId), v.listedAt]));

  return (
    <div className="space-y-4">
      <section aria-label="Inventory versions" className={card}>
        <div className="px-4 pt-4 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Inventory versions</h2>
          <p className="text-xs text-slate-500">Every change to these seats makes a new listing with a new inventory id. Times are US Eastern.</p>
        </div>
        {record.versions.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-400">No versions recorded for these seats.</p> : (
          <div className="overflow-x-auto border-t border-slate-100">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 bg-slate-50/70">
                <th scope="col" className={TH}>Inventory id</th><th scope="col" className={TH}>Listed</th><th scope="col" className={`${TH} text-right`}>Price</th>
                <th scope="col" className={`${TH} text-right`}>Change</th><th scope="col" className={`${TH} text-right`}>Qty</th><th scope="col" className={TH}>In CSV</th>
                <th scope="col" className={TH}>Left CSV</th><th scope="col" className={TH}>Live on</th><th scope="col" className={TH}>Orders</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {record.versions.map((v, i) => {
                  const prev = record.versions[i - 1];
                  const ch = prev ? pctChange(v.price, prev.price) : null;
                  const os = ordersByVersion.get(String(v.inventoryId)) ?? [];
                  const live = (v.markets ?? []).filter((m) => m.state === 'live');
                  return (
                    <tr key={v.inventoryId} className={v.inventoryId === highlight ? 'bg-indigo-50/60' : ''}>
                      <td className="px-3 py-2 font-mono text-xs text-slate-600 whitespace-nowrap">{v.inventoryId}{v.inventoryId === highlight && <span className="ml-1 font-sans text-[10px] font-semibold text-indigo-700">sold on this</span>}</td>
                      <td className="px-3 py-2 text-xs whitespace-nowrap">{when(v.listedAt)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(v.price)}</td>
                      <td className={`px-3 py-2 text-right tabular-nums ${ch == null ? 'text-slate-300' : ch <= -5 ? 'text-amber-700 font-semibold' : ch >= 5 ? 'text-sky-700' : 'text-slate-500'}`}>{ch == null ? '—' : `${ch > 0 ? '+' : ''}${ch}%`}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{v.quantity ?? '—'}</td>
                      <td className="px-3 py-2 text-xs whitespace-nowrap">{when(v.shippedAt)}</td>
                      <td className="px-3 py-2 text-xs whitespace-nowrap">{v.removedAt ? when(v.removedAt) : <span className="text-slate-400">{v.shippedAt ? 'still listed or sold' : '—'}</span>}</td>
                      <td className="px-3 py-2 text-[11px] text-slate-600 min-w-[9rem]">{v.markets ? (live.length ? live.map((m) => <span key={m.market} className="inline-block mr-2 whitespace-nowrap">{m.market} {m.lagMin != null ? minutesText(m.lagMin) : ''}</span>) : <span className="text-slate-400">not confirmed</span>) : <span className="text-slate-300">not sampled</span>}</td>
                      <td className="px-3 py-2 text-xs whitespace-nowrap">{os.length ? os.map((o) => <Link key={o.order_id} href={orderHref(o.order_id)} className={`inline-block mr-1 px-1.5 py-0.5 rounded ${STATUS_CLS[o.status ?? ''] ?? 'bg-slate-100 text-slate-700'}`}>{o.status === 'rejected' ? 'NLA' : o.status}</Link>) : <span className="text-slate-300">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label="Drop holds" className={card}>
        <div className="px-4 pt-4 pb-3">
          <h2 className="text-sm font-semibold text-slate-900">Drop holds on these seats</h2>
          <p className="text-xs text-slate-500">When the drop hold kept a version out of the CSV, why, and when it joined. Kept permanently.</p>
        </div>
        {record.drops.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-400">These seats never came through the drop hold.</p> : (
          <div className="overflow-x-auto border-t border-slate-100">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 bg-slate-50/70">
                <th scope="col" className={TH}>Inventory id</th><th scope="col" className={TH}>Why held</th><th scope="col" className={TH}>Detected</th><th scope="col" className={TH}>Held</th>
                <th scope="col" className={TH}>Joined CSV</th><th scope="col" className={`${TH} text-right`}>Price</th><th scope="col" className={`${TH} text-right`}>Cost / face</th><th scope="col" className={TH}>Tags</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {record.drops.map((d) => (
                  <tr key={`${d.inventoryId}-${d.heldAt}`}>
                    <td className="px-3 py-2 font-mono text-xs text-slate-600"><Link href={`/dashboard/drops/listing/${d.inventoryId}`} className="hover:text-blue-600">{d.inventoryId}</Link></td>
                    <td className="px-3 py-2 whitespace-nowrap">{REASON[d.reason ?? ''] ?? d.reason}{d.cutPct != null && <span className="ml-1 text-amber-700 font-semibold">−{d.cutPct}%</span>}</td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap">{when(d.detectedAt)}</td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap">{when(d.heldAt)}{d.joinedAt && <div className="text-slate-500">for {minutesText((new Date(d.joinedAt).getTime() - new Date(d.heldAt).getTime()) / 60_000)}</div>}</td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap">{d.joinedAt ? when(d.joinedAt) : <span className="text-slate-400">never joined</span>}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{money(d.heldPrice)}{d.joinedPrice != null && d.joinedPrice !== d.heldPrice && <div className="text-xs text-slate-500">→ {money(d.joinedPrice)}</div>}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-xs whitespace-nowrap">{money(d.cost)} / {money(d.facePrice)}</td>
                    <td className="px-3 py-2 text-xs text-slate-500">{d.tags || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label="Orders on these seats" className={card}>
        <div className="px-4 pt-4 pb-3"><h2 className="text-sm font-semibold text-slate-900">Orders on these seats</h2></div>
        {record.orders.length === 0 ? <p className="px-4 pb-4 text-sm text-slate-400">No orders on any version of these seats.</p> : (
          <div className="overflow-x-auto border-t border-slate-100">
            <table className="min-w-full text-sm">
              <thead><tr className="text-left text-[11px] uppercase tracking-wide text-slate-500 bg-slate-50/70">
                <th scope="col" className={TH}>Order</th><th scope="col" className={TH}>Ordered</th><th scope="col" className={TH}>Marketplace</th><th scope="col" className={`${TH} text-right`}>Qty</th>
                <th scope="col" className={`${TH} text-right`}>Total</th><th scope="col" className={TH}>Status</th><th scope="col" className={TH}>Sold on version</th><th scope="col" className={TH}>Version age at sale</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {record.orders.map((o) => {
                  const listed = listedOf.get(String(o.custom_inventory_id));
                  const age = listed && o.order_date ? (new Date(o.order_date).getTime() - new Date(listed).getTime()) / 60_000 : null;
                  return (
                    <tr key={o.order_id}>
                      <td className="px-3 py-2 font-mono text-xs"><Link href={orderHref(o.order_id)} className="text-blue-700 hover:underline">{o.order_id}</Link></td>
                      <td className="px-3 py-2 text-xs whitespace-nowrap">{when(o.order_date)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{o.marketplace}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{o.quantity}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(o.total)}</td>
                      <td className="px-3 py-2"><span className={`text-xs font-semibold px-1.5 py-0.5 rounded ${STATUS_CLS[o.status ?? ''] ?? 'bg-slate-100 text-slate-700'}`}>{o.status === 'rejected' ? 'NLA' : o.status}</span>{o.status === 'rejected' && o.reason && <div className="text-[11px] text-rose-700">{o.reason}</div>}</td>
                      <td className="px-3 py-2 font-mono text-xs text-slate-600">{o.custom_inventory_id || '—'}</td>
                      <td className="px-3 py-2 text-xs">{minutesText(age)}{o.origin?.pulledMin != null && <div className="text-rose-700">pulled from CSV {minutesText(o.origin.pulledMin)} before</div>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
