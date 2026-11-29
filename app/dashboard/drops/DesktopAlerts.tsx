'use client';
import { useEffect, useState } from 'react';
import { BellRing, BellOff } from 'lucide-react';

/** Lets the browser show watch alerts as desktop notifications, which reach you while the portal tab is in the background. */
export default function DesktopAlerts() {
  const [state, setState] = useState<'unknown' | 'unsupported' | NotificationPermission>('unknown');
  useEffect(() => { setState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission); }, []);
  if (state === 'unknown' || state === 'unsupported') return null;
  if (state === 'granted') return <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700"><BellRing className="h-3.5 w-3.5" aria-hidden />Desktop alerts on in this browser</span>;
  if (state === 'denied') return <span className="inline-flex items-center gap-1.5 text-xs text-slate-500"><BellOff className="h-3.5 w-3.5" aria-hidden />Desktop alerts are blocked in this browser&rsquo;s site settings</span>;
  return (
    <button type="button" onClick={() => Notification.requestPermission().then(setState)}
      className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-purple-700 ring-1 ring-purple-200 hover:bg-purple-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300">
      <BellRing className="h-3.5 w-3.5" aria-hidden />Turn on desktop alerts
    </button>
  );
}
