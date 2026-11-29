'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { BellRing, X } from 'lucide-react';

/**
 * Watch-area alerts on every portal page: a pop-up in the corner, and a desktop notification when the browser has
 * been allowed to show them (the Drops page has the button). Asks the server every few seconds for alerts newer
 * than the last answer; a user without access to Drops gets a refusal once and the asking stops.
 */

const EVERY_MS = 10_000;
interface Alert { id: string; text: string; at: string }

export default function WatchAlerts() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const since = useRef(0);

  useEffect(() => {
    let stopped = false;
    const ask = async () => {
      try {
        const res = await fetch(`/api/drops/watch-alerts?since=${since.current}`, { cache: 'no-store' });
        if (res.status === 401 || res.status === 403) { stopped = true; clearInterval(timer); return; }
        if (!res.ok) return;
        const data = (await res.json()) as { now: number; alerts: Alert[] };
        const first = since.current === 0;
        since.current = data.now;
        if (first || stopped || data.alerts.length === 0) return; // opening a page is silent
        setAlerts((cur) => [...data.alerts.filter((a) => !cur.some((c) => c.id === a.id)), ...cur].slice(0, 4));
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          // The tag makes several open tabs show one notification, not one each
          for (const a of data.alerts) new Notification('Watched drop', { body: a.text, tag: a.id });
        }
      } catch { /* offline or mid-deploy: try again next time */ }
    };
    const timer = setInterval(ask, EVERY_MS);
    void ask();
    return () => { stopped = true; clearInterval(timer); };
  }, []);

  if (alerts.length === 0) return null;
  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 right-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
      {alerts.map((a) => (
        <div key={a.id} className="flex items-start gap-3 rounded-xl bg-white p-3.5 shadow-lg ring-1 ring-purple-200">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-purple-50"><BellRing className="h-4 w-4 text-purple-600" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm leading-snug text-slate-800">{a.text}</p>
            <Link href="/dashboard/drops?range=all&sort=newest" onClick={() => setAlerts((cur) => cur.filter((c) => c.id !== a.id))}
              className="mt-1 inline-block rounded text-xs font-semibold text-purple-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300">Open Seat Drops</Link>
          </div>
          <button onClick={() => setAlerts((cur) => cur.filter((c) => c.id !== a.id))} aria-label="Dismiss this alert"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300"><X className="h-4 w-4" aria-hidden /></button>
        </div>
      ))}
    </div>
  );
}
