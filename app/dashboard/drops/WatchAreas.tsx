import Link from 'next/link';
import { BellRing, Trash2 } from 'lucide-react';
import dbConnect from '@/lib/dbConnect';
import { Event } from '@/models/eventModel';
import { DropSettings } from '@/models/dropSettingsModel';
import { DropWatch, DropWatchAlert } from '@/models/dropWatchModel';
import { toggleDropWatch, deleteDropWatch, setWatchWhatsApp } from '@/actions/dropActions';
import { watchText, type DropWatch as Watch } from '@/lib/dropWatchRules';
import { WA_GAP_MIN, WA_MAX_DAY } from '@/lib/dropWatch';
import { whatsAppStatus, refreshWhatsAppSettings } from '@/lib/whatsappClient.js';
import WatchForm from './WatchForm';
import DesktopAlerts from './DesktopAlerts';

/**
 * Watch areas: events, sections, rows or price ranges that send an alert the moment a drop or price cut lands in
 * them. Alerts always show in the portal; Discord and WhatsApp are extra, each with its own status here.
 * lib/dropWatch does the checking and sending.
 */

const when = (d: Date | string) => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const day = (d?: Date | string) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');

export default async function WatchAreas() {
  await dbConnect();
  const [watches, alerts, events, settings, wa] = await Promise.all([
    DropWatch.find({}).sort({ createdAt: -1 }).lean() as unknown as Promise<Array<Watch & { _id: unknown; eventName?: string }>>,
    DropWatchAlert.find({}).sort({ at: -1 }).limit(200).lean() as unknown as Promise<Array<{ _id: string; watchId: string; text: string; sent: boolean; waAt?: Date | null; at: Date }>>,
    Event.find({ Event_DateTime: { $gte: new Date() }, Event_ID: { $nin: [null, ''] } }, { Event_ID: 1, Event_Name: 1, Event_DateTime: 1, Venue: 1, _id: 0 }).sort({ Event_DateTime: 1 }).lean() as unknown as Promise<Array<{ Event_ID: string; Event_Name?: string; Event_DateTime?: Date; Venue?: string }>>,
    DropSettings.findOne({ key: 'singleton' }, { discordWebhookUrl: 1, watchWhatsApp: 1 }).lean() as unknown as Promise<{ discordWebhookUrl?: string; watchWhatsApp?: boolean } | null>,
    (refreshWhatsAppSettings() as Promise<{ recipients?: string[] }>).catch(() => ({ recipients: [] as string[] })),
  ]);
  const options = events.map((e) => ({ value: e.Event_ID, label: e.Event_Name || e.Event_ID, hint: [day(e.Event_DateTime), (e.Venue ?? '').split(',')[0]].filter(Boolean).join(', ') }));
  const eventDay = new Map(events.map((e) => [e.Event_ID, day(e.Event_DateTime)]));
  const byWatch = (id: string) => alerts.filter((a) => a.watchId === id);
  const status = whatsAppStatus() as { state?: string; configuredTo?: string | null };
  const numbers = wa.recipients?.length ?? 0, linked = status.state === 'ready', waOn = !!settings?.watchWhatsApp;
  const active = watches.filter((w) => w.isActive !== false).length;

  return (
    <section aria-label="Watch areas" className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div className="flex items-start gap-3 p-5">
        <span className="w-9 h-9 rounded-lg bg-purple-50 flex items-center justify-center shrink-0"><BellRing className="w-5 h-5 text-purple-600" aria-hidden /></span>
        <div>
          <h2 className="text-sm font-semibold text-slate-800">Watch areas{watches.length > 0 && <span className="ml-2 text-xs font-normal text-slate-500">{active} watching{active < watches.length && `, ${watches.length - active} paused`}</span>}</h2>
          <p className="text-xs text-slate-500 mt-0.5">Be told the moment new seats drop or a price is cut in an event, section, row or price range you care about. Checked every 10 seconds.</p>
        </div>
      </div>

      {/* Where alerts go: one tile per channel, each saying whether it is on and how to turn it on */}
      <div className="grid gap-px bg-slate-100 border-y border-slate-100 sm:grid-cols-2 lg:grid-cols-4">
        <Channel name="In the portal" on note="A pop-up on every page. Always on." />
        <Channel name="Desktop" on={null} note="Shows while the portal tab is in the background."><DesktopAlerts /></Channel>
        <Channel name="Discord" on={!!settings?.discordWebhookUrl} note={settings?.discordWebhookUrl ? 'Posted to the webhook saved in Hold and price-cut settings.' : 'Save a webhook in Hold and price-cut settings, below, to turn it on.'} />
        <Channel name="WhatsApp" on={waOn && numbers > 0 && linked}
          note={numbers === 0 ? 'No number is set up yet.' : !linked ? 'WhatsApp is not connected.' : `To ${status.configuredTo ?? `${numbers} number${numbers === 1 ? '' : 's'}`}. One message at most every ${WA_GAP_MIN} minutes, ${WA_MAX_DAY} a day.`}>
          {numbers === 0 || !linked ? (
            <Link href="/dashboard/coverage" className="rounded text-xs font-semibold text-purple-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300">Set it up on the Coverage page</Link>
          ) : (
            <form action={setWatchWhatsApp}>
              <input type="hidden" name="on" value={waOn ? '0' : '1'} />
              <button className={`rounded-lg px-3 py-1.5 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300 ${waOn ? 'text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50' : 'bg-purple-600 text-white hover:bg-purple-700'}`}>{waOn ? 'Turn off' : 'Turn on'}</button>
            </form>
          )}
        </Channel>
      </div>

      <div className="p-5 border-b border-slate-100">
        <h3 className="text-xs font-semibold text-slate-700 mb-3">Watch a new area</h3>
        <WatchForm events={options} />
      </div>

      {watches.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-slate-500">Nothing is being watched yet. Choose an event above to start.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {watches.map((w) => {
            const id = String(w._id), mine = byWatch(id), on = w.isActive !== false, over = !eventDay.has(w.eventId);
            return (
              <li key={id} className={`flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 ${on && !over ? '' : 'bg-slate-50'}`}>
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${over ? 'bg-slate-300' : on ? 'bg-emerald-500' : 'bg-amber-400'}`} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm font-medium ${on && !over ? 'text-slate-900' : 'text-slate-500'}`}>
                    {w.eventName || w.eventId}
                    {eventDay.get(w.eventId) && <span className="ml-2 text-xs font-normal text-slate-500">{eventDay.get(w.eventId)}</span>}
                    {over && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">Event over</span>}
                    {!on && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Paused</span>}
                  </p>
                  <p className="text-sm text-slate-600">{watchText(w)}</p>
                </div>
                <p className="w-44 text-xs text-slate-500">
                  {mine.length === 0 ? 'No alerts yet' : <><span className="font-semibold text-slate-800">{mine.length}</span> {mine.length === 1 ? 'alert' : 'alerts'} in 30 days<br />Latest {when(mine[0].at)}</>}
                </p>
                <form action={toggleDropWatch}>
                  <input type="hidden" name="id" value={id} />
                  <button className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300">{on ? 'Pause' : 'Resume'}</button>
                </form>
                <form action={deleteDropWatch}>
                  <input type="hidden" name="id" value={id} />
                  <button aria-label={`Stop watching ${w.eventName || w.eventId}, ${watchText(w)}`} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"><Trash2 className="h-4 w-4" aria-hidden /></button>
                </form>
              </li>
            );
          })}
        </ul>
      )}

      {alerts.length > 0 && (
        <details className="border-t border-slate-100">
          <summary className="cursor-pointer px-5 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-300">Recent alerts ({Math.min(alerts.length, 20)})</summary>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {alerts.slice(0, 20).map((a) => (
              <li key={a._id} className="flex flex-wrap gap-x-4 px-5 py-2 text-sm">
                <span className="w-32 shrink-0 text-xs text-slate-500">{when(a.at)}</span>
                <span className="min-w-0 flex-1 text-slate-700">{a.text}</span>
                <span className="text-xs text-slate-500">{['Portal', a.sent && 'Discord', a.waAt && 'WhatsApp'].filter(Boolean).join(', ')}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** One place an alert goes: its name, whether it is on (null: the control says), a line of help and an optional control. */
function Channel({ name, on, note, children }: { name: string; on: boolean | null; note: string; children?: React.ReactNode }) {
  return (
    <div className="bg-white px-5 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-slate-800">{name}</h3>
        {on !== null && <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${on ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>{on ? 'On' : 'Off'}</span>}
      </div>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">{note}</p>
      {children && <div className="mt-2">{children}</div>}
    </div>
  );
}
