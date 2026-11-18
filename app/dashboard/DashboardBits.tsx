'use client';

import { Children, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

/**
 * The few pieces of the server-rendered dashboard that need the browser:
 * times shown in the viewer's own timezone, show-more lists, and the ping that
 * wakes the auto-stop scheduler.
 */

const FORMATS: Record<'date' | 'datetime' | 'time', Intl.DateTimeFormatOptions> = {
  date: { year: 'numeric', month: 'short', day: 'numeric' },
  datetime: { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true },
  time: { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false },
};

/** A timestamp in the viewer's timezone. The server's guess is replaced once the page loads. */
export function LocalTime({ iso, format = 'datetime' }: { iso: string | null | undefined; format?: 'date' | 'datetime' | 'time' }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (iso) setText(format === 'date' ? new Date(iso).toLocaleDateString('en-US', FORMATS.date) : new Date(iso).toLocaleString('en-US', FORMATS[format]));
  }, [iso, format]);
  if (!iso) return <>N/A</>;
  return <time dateTime={iso} suppressHydrationWarning>{text ?? ' '}</time>;
}

/** Shows the first `initial` items, with a button for the rest. `moreLabel` may use {n} for how many are hidden. */
export function ExpandableList({
  children, initial = 5, moreLabel, className = 'space-y-2', buttonClassName,
}: {
  children: React.ReactNode; initial?: number; moreLabel: string; className?: string; buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const items = Children.toArray(children);
  const hidden = items.length - initial;
  return (
    <>
      <div className={className}>{open ? items : items.slice(0, initial)}</div>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className={buttonClassName ?? 'w-full mt-3 flex items-center justify-center space-x-2 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-800 bg-slate-50 hover:bg-slate-100 rounded-xl transition-colors duration-150'}
        >
          {open
            ? <><ChevronUp className="w-4 h-4" /><span>Show Less</span></>
            : <><ChevronDown className="w-4 h-4" /><span>{moreLabel.replace('{n}', String(hidden))}</span></>}
        </button>
      )}
    </>
  );
}

/** The auto-stop scheduler starts when its route is first loaded; opening the dashboard makes sure it has. */
export function SchedulerPing() {
  useEffect(() => { fetch('/api/auto-delete').catch(() => {}); }, []);
  return null;
}
