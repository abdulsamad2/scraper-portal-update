'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { setPriceGuardPct } from '@/actions/eventActions';
import type { PriceGuardHold } from '@/lib/priceGuardHolds';

type Pcts<T> = { resale: T; standard: T };

interface Props {
  eventId: string;
  /** The event's own settings; null means that ticket type uses the default. */
  own: Pcts<number | null>;
  /** The Export CSV page's defaults. */
  defaults: Pcts<number>;
  holds: PriceGuardHold[];
  /** The master switch on the Export CSV page. */
  enabled: boolean;
}

const TYPES = [['resale', 'Resale (fan and broker)'], ['standard', 'Standard']] as const;

export default function PriceGuardCard({ eventId, own, defaults, holds, enabled }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  // An empty box means "use the default", so the default shows as the placeholder.
  const [input, setInput] = useState<Pcts<string>>({
    resale: own.resale === null ? '' : String(own.resale),
    standard: own.standard === null ? '' : String(own.standard),
  });
  const [error, setError] = useState<string | null>(null);

  const parse = (text: string): number | null | undefined => {
    if (text.trim() === '') return null;
    const n = Number(text);
    return Number.isInteger(n) && n >= 0 && n <= 100 ? n : undefined; // undefined = not valid
  };
  const next = { resale: parse(input.resale), standard: parse(input.standard) };
  const valid = next.resale !== undefined && next.standard !== undefined;
  const dirty = next.resale !== own.resale || next.standard !== own.standard;

  const save = () => {
    if (!valid) return;
    setError(null);
    startTransition(async () => {
      const result = await setPriceGuardPct(eventId, next as Pcts<number | null>);
      if (result && 'error' in result && result.error) { setError(result.error); return; }
      router.refresh();
    });
  };

  const effective = { resale: own.resale ?? defaults.resale, standard: own.standard ?? defaults.standard };
  const badge = !enabled || (effective.resale === 0 && effective.standard === 0)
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
        {!enabled && (
          <p role="status" className="text-xs font-semibold text-slate-600">
            Price Guard is switched off on the Export CSV page. Nothing is held until it is switched back on.
          </p>
        )}
        <p className="text-xs text-slate-500">
          A listing priced below this share of its section&apos;s middle price is kept out of the CSV.
          At 50%, in a section selling around $100, anything under $50 is held.
        </p>

        <div className="grid grid-cols-2 gap-3">
          {TYPES.map(([key, label]) => (
            <div key={key}>
              <label htmlFor={`price-guard-${key}`} className="block text-[11px] font-semibold text-slate-600 mb-1">{label}</label>
              <div className="flex items-center gap-1.5">
                <input
                  id={`price-guard-${key}`}
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={input[key]}
                  placeholder={String(defaults[key])}
                  onChange={(e) => setInput((prev) => ({ ...prev, [key]: e.target.value }))}
                  disabled={isPending}
                  className="w-20 text-center border border-slate-200 rounded-md py-1.5 text-sm font-bold placeholder:font-normal placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-400 outline-none"
                />
                <span className="text-xs text-slate-500">%</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                {own[key] === null
                  ? <>Default: {defaults[key] === 0 ? 'off' : `${defaults[key]}%`}</>
                  : own[key] === 0 ? <>Off for this event</> : <>Set for this event</>}
              </p>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-slate-400">Leave a box empty to use the default from the Export CSV page. 0 turns that type off.</p>
          <button
            type="button"
            onClick={save}
            disabled={isPending || !valid || !dirty}
            className="shrink-0 px-3 py-1.5 rounded-md bg-blue-600 text-white text-xs font-semibold disabled:opacity-40 hover:bg-blue-700 transition-colors"
          >
            {isPending ? 'Saving…' : 'Save'}
          </button>
        </div>

        {!valid && <p role="alert" className="text-xs text-red-600">Enter a whole number from 0 to 100, or leave it empty.</p>}
        {error && <p role="alert" className="text-xs text-red-600">{error}</p>}

        <div>
          <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mb-1.5">
            Excluded from the CSV by Price Guard
          </p>
          {holds.length === 0 ? (
            <p className="text-xs text-slate-500">No listing of this event is excluded right now.</p>
          ) : (
            <ul className="space-y-1.5 max-h-80 overflow-y-auto">
              {holds.map((h) => (
                <li key={h.inventoryId} className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/60 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-700">
                      Sec {h.section} · Row {h.row} ×{h.quantity} · {h.ticketType === 'resale' ? 'Resale' : 'Standard'}
                    </p>
                    <p className="text-[11px] text-slate-500">held: {h.reason}</p>
                    <p className="text-[11px] text-slate-500">
                      {h.releasePrice ? <>lists again at ${h.releasePrice.toFixed(2)} or more</> : <>lists again once Ticketmaster shows a price</>}
                    </p>
                  </div>
                  <span className="text-xs font-bold text-slate-700 shrink-0">${h.price.toFixed(2)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
