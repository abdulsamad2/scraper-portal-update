'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';

export interface FilterOption { key: string; label: string; href: string; count?: number; hint?: string; share?: number }

const TONES = {
  indigo: { on: 'bg-indigo-50 text-indigo-700 ring-indigo-300', bar: 'bg-indigo-500', check: 'text-indigo-600' },
  violet: { on: 'bg-violet-50 text-violet-700 ring-violet-300', bar: 'bg-violet-500', check: 'text-violet-600' },
} as const;

/**
 * A compact dropdown of filter links for the scorecard toolbar. The choice
 * lives in the URL, so picking one is a plain navigation; this only handles
 * opening and closing (outside click, Escape, after a pick).
 */
export default function FilterMenu({ label, icon, selected, options, tone, capitalize }: {
  label: string; icon: React.ReactNode; selected: string; options: FilterOption[]; tone: keyof typeof TONES; capitalize?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const current = options.find((o) => o.key === selected);
  const t = TONES[tone];
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="true"
        className={`inline-flex items-center gap-1.5 h-9 pl-2.5 pr-2 text-[13px] rounded-xl ring-1 ring-inset transition whitespace-nowrap ${selected ? t.on : 'bg-white text-slate-700 ring-slate-200 hover:ring-slate-300 hover:bg-slate-50'}`}>
        <span className="opacity-60" aria-hidden>{icon}</span>
        <span className="text-slate-400 font-normal hidden sm:inline">{label}:</span>
        <span className={`font-medium max-w-[9rem] truncate ${capitalize ? 'capitalize' : ''}`}>{current?.label ?? 'All'}</span>
        <ChevronDown className={`w-3.5 h-3.5 opacity-60 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label={label}
          className="absolute left-0 top-full mt-2 z-40 w-[min(20rem,calc(100vw-2rem))] rounded-2xl bg-white ring-1 ring-slate-200 shadow-xl shadow-slate-900/10 p-1.5 max-h-[60vh] overflow-y-auto overscroll-contain">
          {options.map((o) => {
            const on = o.key === selected;
            return (
              <Link key={o.key || 'all'} href={o.href} role="menuitem" onClick={() => setOpen(false)} aria-current={on ? 'true' : undefined}
                className={`flex flex-col gap-1 rounded-xl px-2.5 py-2 transition ${on ? 'bg-slate-50' : 'hover:bg-slate-50'}`}>
                <span className="flex items-center gap-2 text-sm">
                  <Check className={`w-3.5 h-3.5 shrink-0 ${on ? t.check : 'opacity-0'}`} aria-hidden />
                  <span className={`flex-1 truncate ${on ? 'font-semibold text-slate-900' : 'text-slate-700'} ${capitalize ? 'capitalize' : ''}`}>{o.label}</span>
                  {o.count != null && <span className="text-xs tabular-nums text-slate-500">{o.count.toLocaleString('en-US')}</span>}
                </span>
                {(o.share != null || o.hint) && (
                  <span className="flex items-center gap-2 ml-[1.375rem]">
                    {o.share != null && (
                      <span className="flex-1 h-1 rounded-full bg-slate-100 overflow-hidden" aria-hidden>
                        <span className={`block h-full rounded-full ${t.bar}`} style={{ width: `${Math.max(o.share ? 2 : 0, o.share)}%` }} />
                      </span>
                    )}
                    {o.hint && <span className="text-[11px] text-slate-400 whitespace-nowrap">{o.hint}</span>}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
