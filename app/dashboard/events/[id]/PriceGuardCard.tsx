'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { setPriceGuardPct } from '@/actions/eventActions';
import type { PriceGuardHold } from '@/lib/priceGuardHolds';

interface Props {
  eventId: string;
  /** The event's own setting; null means it uses the default. */
  eventPct: number | null;
  defaultPct: number;
  holds: PriceGuardHold[];
}

export default function PriceGuardCard({ eventId, eventPct, defaultPct, holds }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const effective = eventPct ?? defaultPct;
  const [input, setInput] = useState(String(effective));
  const [error, setError] = useState<string | null>(null);

  const save = (pct: number | null) => {
    setError(null);
    startTransition(async () => {
      const result = await setPriceGuardPct(eventId, pct);
      if (result?.error) { setError(result.error); return; }
      if (pct === null) setInput(String(defaultPct));
      router.refresh();
    });
  };

  const parsed = Number(input);
  const valid = input.trim() !== '' && Number.isInteger(parsed) && parsed >= 0 && parsed <= 100;
  const off = effective === 0;
  const badge = off
    ? { text: 'OFF', cls: 'bg-slate-100 text-slate-500' }
    : holds.length > 0
      ? { text: `${holds.length} HELD`, cls: 'bg-amber-100 text-amber-800' }
      : { text: 'NOTHING HELD', cls: 'bg-green-100 text-green-700' };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-lg bg-amber-50 flex items-center justify-center">
            <ShieldCheck size={14} className="text-amber-600" />
          </span>
          <h2 className="text-sm font-bold text-slate-700">Price Guard</h2>
        </div>
        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${badge.cls}`}>{badge.text}</span>
      </div>

      <div className="px-5 py-4 space-y-3">
        <p className="text-xs text-slate-500">
          A resale listing priced below this share of its section&apos;s middle price is kept out of the CSV.
          0 turns it off for this event.
        </p>

        <div className="flex items-center gap-2">
          <label htmlFor="price-guard-pct" className="sr-only">Price Guard percentage</label>
          <input
            id="price-guard-pct"
            type="number"
            min={0}
            max={100}
            step={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isPending}
            className="w-20 text-center border border-slate-200 rounded-md py-1.5 text-sm font-bold focus:ring-2 focus:ring-blue-500 focus:border-blue-400 outline-none"
          />
          <span className="text-xs text-slate-500">% of median</span>
          <button
            type="button"
            onClick={() => save(parsed)}
            disabled={isPending || !valid || parsed === effective}
            className="ml-auto px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-semibold disabled:opacity-40 hover:bg-blue-700 transition-colors"
          >
            {isPending ? 'Saving…' : 'Save'}
          </button>
        </div>

        <p className="text-[11px] text-slate-400">
          {eventPct === null ? (
            <>Using the default ({defaultPct}%).</>
          ) : (
            <>
              Custom for this event.{' '}
              <button type="button" onClick={() => save(null)} disabled={isPending} className="text-blue-600 hover:underline disabled:opacity-40">
                Use the default ({defaultPct}%)
              </button>
            </>
          )}
        </p>

        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}

        {holds.length > 0 && (
          <div>
            <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mb-1.5">Held from the CSV</p>
            <ul className="space-y-1.5 max-h-64 overflow-y-auto">
              {holds.map((h) => (
                <li key={h.inventoryId} className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-700">Sec {h.section} · Row {h.row} ×{h.quantity}</p>
                    <p className="text-[11px] text-slate-500">held: {h.reason}</p>
                  </div>
                  <span className="text-xs font-bold text-slate-700 shrink-0">${h.price.toFixed(2)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
