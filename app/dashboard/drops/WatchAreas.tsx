import { BellRing, Trash2 } from 'lucide-react';
import dbConnect from '@/lib/dbConnect';
import { Event } from '@/models/eventModel';
import { DropSettings } from '@/models/dropSettingsModel';
import { DropWatch, DropWatchAlert } from '@/models/dropWatchModel';
import { toggleDropWatch, deleteDropWatch } from '@/actions/dropActions';
import { watchText, type DropWatch as Watch } from '@/lib/dropWatchRules';
import WatchForm from './WatchForm';
import DesktopAlerts from './DesktopAlerts';

/**
 * Watch areas: events, sections, rows or price ranges that send an alert the moment a drop or price cut lands in
 * them. The alert goes to the Discord webhook saved in the price-cut settings above (lib/dropWatch sends it).
 */

const when = (d: Date | string) => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' });
const day = (d?: Date | string) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');

export default async function WatchAreas() {
  await dbConnect();
  const [watches, alerts, events, settings] = await Promise.all([
    DropWatch.find({}).sort({ createdAt: -1 }).lean() as unknown as Promise<Array<Watch & { _id: unknown; eventName?: string }>>,
    DropWatchAlert.find({}).sort({ at: -1 }).limit(200).lean() as unknown as Promise<Array<{ _id: string; watchId: string; text: string; sent: boolean; at: Date }>>,
    Event.find({ Event_DateTime: { $gte: new Date() }, Event_ID: { $nin: [null, ''] } }, { Event_ID: 1, Event_Name: 1, Event_DateTime: 1, Venue: 1, _id: 0 }).sort({ Event_DateTime: 1 }).lean() as unknown as Promise<Array<{ Event_ID: string; Event_Name?: string; Event_DateTime?: Date; Venue?: string }>>,
    DropSettings.findOne({ key: 'singleton' }, { discordWebhookUrl: 1 }).lean() as unknown as Promise<{ discordWebhookUrl?: string } | null>,
  ]);
  const options = events.map((e) => ({ value: e.Event_ID, label: e.Event_Name || e.Event_ID, hint: [day(e.Event_DateTime), (e.Venue ?? '').split(',')[0]].filter(Boolean).join(', ') }));
  const byWatch = (id: string) => alerts.filter((a) => a.watchId === id);
  const upcoming = new Set(events.map((e) => e.Event_ID));

  return (
    <section aria-label="Watch areas" className="bg-white rounded-xl border border-slate-200 overflow-hidden">
      <div className="flex items-start gap-3 p-5 border-b border-slate-100">
        <span className="w-9 h-9 rounded-lg bg-purple-50 flex items-center justify-center shrink-0"><BellRing className="w-5 h-5 text-purple-600" aria-hidden /></span>
        <div>
          <h2 className="text-sm font-semibold text-slate-800">Watch areas</h2>
          <p className="text-xs text-slate-500 mt-0.5">Get an alert the moment new seats drop or a price is cut in an area you care about: a pop-up on every portal page, a desktop notification, and Discord. Checked every 10 seconds.</p>
        </div>
        <div className="ml-auto shrink-0"><DesktopAlerts /></div>
      </div>

      <div className="p-5 border-b border-slate-100"><WatchForm events={options} /></div>

      {!settings?.discordWebhookUrl && (
        <p className="px-5 py-2.5 text-xs text-slate-600 bg-slate-50 border-b border-slate-100">Alerts show in the portal and as desktop notifications. To get them on your phone too, save a Discord webhook under Price cuts above.</p>
      )}

      {watches.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-slate-500">Nothing is being watched. Pick an event above to start.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {watches.map((w) => {
            const id = String(w._id), mine = byWatch(id), on = w.isActive !== false;
            return (
              <li key={id} className={`flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3 ${on ? '' : 'bg-slate-50'}`}>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-sm font-medium ${on ? 'text-slate-900' : 'text-slate-500'}`}>
                    {w.eventName || w.eventId}
                    {!upcoming.has(w.eventId) && <span className="ml-2 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">Event over</span>}
                    {!on && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Paused</span>}
                  </p>
                  <p className="text-sm text-slate-600">{watchText(w)}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {mine.length === 0 ? 'No alerts yet' : `${mine.length} ${mine.length === 1 ? 'alert' : 'alerts'} in the last 30 days, latest ${when(mine[0].at)}`}
                  </p>
                </div>
                <form action={toggleDropWatch}>
                  <input type="hidden" name="id" value={id} />
                  <button className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-purple-300">{on ? 'Pause' : 'Resume'}</button>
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
                <span className={`text-xs ${a.sent ? 'text-emerald-700' : 'text-slate-400'}`}>{a.sent ? 'Portal and Discord' : 'Portal'}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
