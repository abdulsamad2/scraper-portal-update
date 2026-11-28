import Link from 'next/link';
import { notFound } from 'next/navigation';
import dbConnect from '@/lib/dbConnect';
import { Order } from '@/models/orderModel';
import { loadListingRecord } from '@/lib/listingRecord';
import { inventoryType, minutesText, type OrderOrigin } from '@/lib/orderOriginRules';
import ListingRecordView from '@/components/ListingRecordView';
import OrderTimeline from '../OrderTimeline';
import OriginChip, { RiskBadge, nlaReasonText } from '../OriginChip';

/**
 * One order and the inventory it sold from, rendered on the server: the order, the listing's timeline (drop, hold,
 * CSV, price changes, sale), every version of those seats, the drop holds on them and every order placed on them.
 */

export const dynamic = 'force-dynamic';

type O = {
  order_id: string; status?: string; reason?: string; marketplace?: string; order_date?: Date; occurs_at?: Date;
  event_name?: string; venue?: string; city?: string; state?: string; section?: string; row?: string;
  low_seat?: number | null; high_seat?: number | null; quantity?: number; total?: number; unit_price?: number;
  custom_inventory_id?: string; pos_event_id?: string; ticketmasterUrl?: string; origin?: OrderOrigin | null;
};

const money = (n?: number | null) => (n == null ? '—' : `$${n.toFixed(2)}`);
const when = (d?: Date | string | null) => (d ? new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '—');

export default async function OrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  await dbConnect();
  const order = await Order.findOne({ order_id: decodeURIComponent(orderId) }, { customer_name: 0, customer_email: 0, customer_phone: 0, transfer_to_email: 0 }).lean() as unknown as O | null;
  if (!order) notFound();
  const o: O = JSON.parse(JSON.stringify(order));
  const og = o.origin ?? null;
  const soldOn = og?.inventoryId ?? (Number(o.custom_inventory_id) || null);
  const record = await loadListingRecord({ inventoryId: soldOn, blockKey: og?.blockKey, trail: og?.trail });
  const hoursOut = o.occurs_at && o.order_date ? (new Date(o.occurs_at).getTime() - new Date(o.order_date).getTime()) / 3_600_000 : null;
  const seats = o.low_seat != null && o.high_seat != null ? `${o.low_seat}–${o.high_seat}` : o.low_seat ?? o.high_seat ?? '—';

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      <div>
        <Link href="/dashboard/orders" className="text-xs text-slate-500 hover:text-slate-800">← Orders</Link>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold text-slate-900">{o.event_name || 'Order'}</h1>
          <span className={`text-xs font-semibold px-2 py-0.5 rounded ${o.status === 'rejected' ? 'bg-rose-100 text-rose-800' : o.status === 'delivered' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'}`}>{o.status === 'rejected' ? 'NLA (rejected)' : o.status}</span>
          <RiskBadge order={o} />
        </div>
        <p className="text-sm text-slate-500">
          {o.venue}{o.city ? `, ${o.city}` : ''}{o.state ? `, ${o.state}` : ''} · event {when(o.occurs_at)} · order <span className="font-mono">{o.order_id}</span>
          {o.ticketmasterUrl && <> · <a href={o.ticketmasterUrl} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">Ticketmaster page</a></>}
        </p>
        {o.status === 'rejected' && <p className="mt-1 text-sm text-rose-700">{nlaReasonText(o.reason)}</p>}
      </div>

      <section aria-label="Order" className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
        <Fact label="Seats" value={`${o.section ?? '—'} / ${o.row ?? '—'} / ${seats}`} note={`${o.quantity ?? 0} tickets`} />
        <Fact label="Total" value={money(o.total)} note={`${o.quantity ?? 0} × ${money(o.unit_price)}`} />
        <Fact label="Sold on" value={o.marketplace || '—'} note={when(o.order_date)} />
        <Fact label="Before the event" value={hoursOut == null ? '—' : minutesText(hoursOut * 60)} />
        <Fact label="Inventory type" value={og ? inventoryType(og).label : 'Not tracked'} note={og?.ticketType ?? undefined} />
        <Fact label="Last change before sale" value={og?.minutesListed != null ? minutesText(og.minutesListed) : '—'}
          note={og?.pulledMin != null ? `pulled from CSV ${minutesText(og.pulledMin)} before the sale` : og?.depth != null ? `${og.depth} other listing(s) in the section` : undefined} red={og?.pulledMin != null} />
      </section>

      <section aria-label="Listing timeline" className="bg-white rounded-2xl ring-1 ring-slate-200 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Listing timeline</h2>
          <OriginChip origin={og} />
        </div>
        <OrderTimeline order={o} />
      </section>

      <ListingRecordView record={record} highlight={soldOn} />
    </div>
  );
}

function Fact({ label, value, note, red }: { label: string; value: string; note?: string; red?: boolean }) {
  return (
    <div className="bg-white rounded-xl ring-1 ring-slate-200 shadow-sm p-3">
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className={`text-sm font-semibold mt-0.5 ${red ? 'text-rose-700' : 'text-slate-900'}`}>{value}</p>
      {note && <p className={`text-[11px] mt-0.5 ${red ? 'text-rose-700' : 'text-slate-500'}`}>{note}</p>}
    </div>
  );
}
