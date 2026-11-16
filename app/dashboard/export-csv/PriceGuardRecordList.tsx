import React from 'react';
import Link from 'next/link';
import moment from 'moment';
import { Shield } from 'lucide-react';
import type { PriceGuardEventSummary } from '@/lib/priceGuardHolds';

export interface PriceGuardRecord {
  heldNow: number;
  eventsHeld: number;
  releasedRecently: number;
  events: PriceGuardEventSummary[];
}

/**
 * A summary of what Price Guard is keeping out of the CSV, one line per event.
 * The listings themselves, and that event's own settings, are on its page.
 */
export default function PriceGuardRecordList({ record }: { record: PriceGuardRecord | null }) {
  if (!record) return null;
  const th = 'px-3 py-2 text-left text-[10px] font-bold uppercase tracking-wide text-slate-500 whitespace-nowrap';
  const td = 'px-3 py-2 text-xs text-slate-700 whitespace-nowrap';

  return (
    <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-700 flex items-center gap-2">
          <Shield className="w-4 h-4 text-amber-500" /> Price Guard — kept out of the CSV
        </h2>
        <span className={`text-[11px] font-bold px-2 py-0.5 rounded ${record.heldNow > 0 ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-700'}`}>
          {record.heldNow > 0
            ? `${record.heldNow} LISTING${record.heldNow === 1 ? '' : 'S'} HELD ON ${record.eventsHeld} EVENT${record.eventsHeld === 1 ? '' : 'S'}`
            : 'NOTHING HELD'}
        </span>
      </div>

      <div className="px-5 py-4 space-y-3">
        <p className="text-xs text-slate-500">
          As of the last CSV run. Open an event to see which listings are held, the price each goes back on sale at,
          and to change that event&apos;s own settings. The defaults are under Price Guard in the settings below.
          {record.releasedRecently > 0 && <> {record.releasedRecently} listing{record.releasedRecently === 1 ? ' has' : 's have'} gone back on sale in the last 30 days.</>}
        </p>

        {record.events.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-slate-200 max-h-96 overflow-y-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50 sticky top-0">
                <tr>
                  <th scope="col" className={th}>Event</th>
                  <th scope="col" className={`${th} text-right`}>Held</th>
                  <th scope="col" className={`${th} text-right`}>Resale</th>
                  <th scope="col" className={`${th} text-right`}>Standard</th>
                  <th scope="col" className={th}>Held since</th>
                  <th scope="col" className={th}><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {record.events.map((e) => (
                  <tr key={`${e.eventId}-${e.eventName}`}>
                    <td className={`${td} max-w-[22rem] truncate font-medium`}>{e.eventName || 'Event'}</td>
                    <td className={`${td} text-right tabular-nums font-semibold`}>{e.held}</td>
                    <td className={`${td} text-right tabular-nums`}>{e.resale}</td>
                    <td className={`${td} text-right tabular-nums`}>{e.standard}</td>
                    <td className={td}>{moment(e.since).format('MMM D, h:mm A')}</td>
                    <td className={`${td} text-right`}>
                      {e.eventId && (
                        <Link href={`/dashboard/events/${e.eventId}`} className="font-semibold text-blue-700 hover:underline">
                          View listings<span className="sr-only"> for {e.eventName}</span>
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {record.eventsHeld > record.events.length && (
          <p className="text-[11px] text-slate-500">Showing the {record.events.length} events holding the most, of {record.eventsHeld}.</p>
        )}
      </div>
    </section>
  );
}
