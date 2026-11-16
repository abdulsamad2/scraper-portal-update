import React from 'react';
import Link from 'next/link';
import moment from 'moment';
import type { PriceGuardHoldEntry } from '@/lib/priceGuardHolds';

export interface PriceGuardRecord {
  heldNow: number;
  entries: PriceGuardHoldEntry[];
}

/** What Price Guard is holding and has recently held, as recorded by the CSV runs. */
export default function PriceGuardRecordList({ record }: { record: PriceGuardRecord | null }) {
  if (!record) return null;
  if (record.entries.length === 0) {
    return <p className="text-[11px] text-slate-500">Nothing has been held yet.</p>;
  }
  return (
    <details className="text-[11px]">
      <summary className="cursor-pointer font-semibold text-slate-700">
        {record.heldNow > 0 ? `${record.heldNow} held now` : 'Nothing held now'} · show record
      </summary>
      <ul className="mt-2 space-y-1.5 max-h-72 overflow-y-auto">
        {record.entries.map((h) => (
          <li key={h.id} className="rounded-md border border-amber-200 bg-white px-2.5 py-1.5">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-slate-700 min-w-0">
                {h.eventId
                  ? <Link href={`/dashboard/events/${h.eventId}`} className="hover:underline">{h.eventName || 'Event'}</Link>
                  : (h.eventName || 'Event')}
              </p>
              <span className={`shrink-0 font-bold ${h.releasedAt ? 'text-slate-400' : 'text-amber-700'}`}>
                {h.releasedAt ? 'RELEASED' : 'HELD'}
              </span>
            </div>
            <p className="text-slate-600">
              Sec {h.section} · Row {h.row} ×{h.quantity} · ${h.price.toFixed(2)} · {h.reason}
            </p>
            <p className="text-slate-400">
              Held {moment(h.firstHeldAt).format('MMM D, h:mm A')}
              {h.releasedAt && <> · released {moment(h.releasedAt).format('MMM D, h:mm A')}</>}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
