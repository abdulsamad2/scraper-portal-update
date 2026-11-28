'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, Check, Search } from 'lucide-react';

export interface ComboOption { value: string; label: string; hint?: string }

/** A drop-down you can type into to filter: arrow keys move, Enter picks, Escape closes. */
export default function Combobox({ options, value, onChange, placeholder, emptyText = 'No matches', disabled, loading, footer }: {
  options: ComboOption[]; value: string; onChange: (v: string) => void; placeholder: string;
  emptyText?: string; disabled?: boolean; loading?: boolean;
  /** An extra action at the bottom of the list, such as typing a value that is not listed. */
  footer?: { label: string; onPick: (query: string) => void };
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const q = query.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const show = () => {
    if (disabled) return;
    setQuery(''); setOpen(true);
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    requestAnimationFrame(() => input.current?.focus());
  };
  const pick = (v: string) => { onChange(v); setOpen(false); };

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => (open ? setOpen(false) : show())} disabled={disabled}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-list`}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm shadow-sm transition-colors hover:border-slate-300 focus:border-purple-400 focus:outline-none focus:ring-2 focus:ring-purple-100 disabled:cursor-not-allowed disabled:bg-slate-50">
        <span className={`truncate ${current ? 'text-slate-900' : 'text-slate-400'}`}>
          {loading ? 'Loading…' : current ? current.label : value || placeholder}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {current?.hint && <span className="text-xs text-slate-400">{current.hint}</span>}
          <ChevronDown size={15} className={`text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div className="absolute z-30 mt-1.5 w-full min-w-[16rem] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg shadow-slate-900/10">
          <div className="flex items-center gap-2 border-b border-slate-100 px-3">
            <Search size={14} className="text-slate-400" />
            <input ref={input} value={query} placeholder="Search…" role="combobox" aria-controls={`${id}-list`} aria-expanded
              aria-activedescendant={shown[active] ? `${id}-${active}` : undefined}
              style={{ outline: 'none' }} // the open list shows where focus is; the global ring would be clipped here
              className="w-full bg-transparent py-2.5 text-sm text-slate-800 placeholder:text-slate-400"
              onChange={(e) => { setQuery(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                else if (e.key === 'Enter') { e.preventDefault(); if (shown[active]) pick(shown[active].value); else if (footer && query.trim()) { footer.onPick(query.trim()); setOpen(false); } }
                else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
              }} />
          </div>
          <ul ref={list} id={`${id}-list`} role="listbox" className="max-h-64 overflow-y-auto py-1">
            {shown.length === 0 && <li className="px-3 py-3 text-sm text-slate-400">{emptyText}</li>}
            {shown.map((o, i) => (
              <li key={o.value} id={`${id}-${i}`} role="option" aria-selected={o.value === value}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(o.value); }}
                className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm ${i === active ? 'bg-purple-50 text-purple-900' : 'text-slate-700'}`}>
                <span className="flex min-w-0 items-center gap-2">
                  <Check size={14} className={o.value === value ? 'text-purple-600' : 'invisible'} />
                  <span className="truncate">{o.label}</span>
                </span>
                {o.hint && <span className="shrink-0 text-xs text-slate-400">{o.hint}</span>}
              </li>
            ))}
          </ul>
          {footer && !(q && options.some((o) => o.value.toLowerCase() === q || o.label.toLowerCase() === q)) && (
            <button type="button" onMouseDown={(e) => { e.preventDefault(); footer.onPick(query.trim()); setOpen(false); }}
              className="w-full border-t border-slate-100 px-3 py-2 text-left text-xs font-medium text-purple-700 hover:bg-purple-50">
              {query.trim() ? `Use "${query.trim()}"` : footer.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
