import Link from 'next/link';
import { notFound } from 'next/navigation';
import { loadListingRecord } from '@/lib/listingRecord';
import ListingRecordView from '@/components/ListingRecordView';

/**
 * The inventory record of a drop that joined the CSV, rendered on the server: the drop hold, every version of the
 * seats, when each went live on each marketplace, and every order they brought.
 */

export const dynamic = 'force-dynamic';

export default async function DropListingPage({ params }: { params: Promise<{ inventoryId: string }> }) {
  const { inventoryId } = await params;
  const id = Number(inventoryId);
  if (!Number.isFinite(id) || id <= 0) notFound();
  const record = await loadListingRecord({ inventoryId: id });
  if (record.versions.length === 0 && record.drops.length === 0) notFound();
  const d = record.drops.at(-1);

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
      <div>
        <Link href="/dashboard/drops" className="text-xs text-slate-500 hover:text-slate-800">← Drops</Link>
        <h1 className="text-xl font-semibold text-slate-900 mt-1">{d?.event_name || 'Listing'}</h1>
        <p className="text-sm text-slate-500">
          {d ? `Section ${d.section} · row ${d.row} · seats ${d.seats || 'GA'} · ${d.quantity ?? '?'} tickets · event ${d.event_date ?? ''}` : `Inventory ${id}`}
          {' · '}{record.orders.length} order(s), {record.orders.filter((o) => o.status === 'rejected').length} NLA
        </p>
      </div>
      <ListingRecordView record={record} highlight={id} />
    </div>
  );
}
