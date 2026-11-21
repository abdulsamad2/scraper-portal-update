import { Suspense, cache } from 'react';
import Link from 'next/link';
import dbConnect from '@/lib/dbConnect';
import { Event } from '@/models/eventModel';
import { EVENUE_EVENTS_COLLECTION, EVENUE_GROUPS_COLLECTION } from '@/lib/evenue';
import { ConsecutiveGroup } from '@/models/seatModel';
import { getAutoDeleteSettings, getAutoDeletePreview } from '@/actions/csvActions';
import { getLastDeletedEvents } from '@/actions/autoDeleteActions';
import { getMonthlyStats } from '@/actions/orderActions';
import {
  Calendar, Package, Activity, ArrowUpRight, TrendingUp, Clock, AlertTriangle, MapPin, Shield, CheckCircle2, Timer, ShoppingCart, XCircle,
} from 'lucide-react';
import ScorecardGlimpse from './ScorecardGlimpse';
import { LocalTime, ExpandableList, SchedulerPing } from './DashboardBits';

/**
 * Dashboard — rendered on the server. Each section loads on its own behind a
 * placeholder, so a slow one (the scorecard counts every listing) never holds
 * up the rest of the page.
 */
export const dynamic = 'force-dynamic';

interface EventDoc {
  _id: string;
  Event_Name: string;
  Event_DateTime: string;
  Venue?: string;
  createdAt: string;
  Available_Seats?: number;
  Skip_Scraping?: boolean;
}

interface AutoDeleteEvent {
  id: string;
  name: string;
  dateTime: string;
  venue?: string;
  isStopped?: boolean;
  detectedTimezone?: string;
}

interface LastDeletedEvent {
  eventId: string;
  eventName: string;
  venue: string;
  eventDateTime: string;
  deletedAt: string;
  timezoneAbbr: string;
  localTimeAtDeletion: string;
  pktTimeAtDeletion: string;
  reason?: 'event-passed' | 'low-seat';
  seatsLeft?: number;
}

// Shared by the sections that need them, so each is read once per request.
// Only the fields shown here: whole event records carry listing-ID lists of up
// to 350 KB each, and reading every one of them took minutes.
const EVENT_FIELDS = { Event_Name: 1, Venue: 1, Event_DateTime: 1, createdAt: 1, Available_Seats: 1, Skip_Scraping: 1 };
const loadEvents = cache(async (): Promise<EventDoc[]> => {
  await dbConnect();
  const events = await Event.aggregate([
    { $project: EVENT_FIELDS },
    // All three rosters, as the events page lists them
    { $unionWith: { coll: 'tc_events', pipeline: [{ $project: EVENT_FIELDS }] } },
    { $unionWith: { coll: EVENUE_EVENTS_COLLECTION, pipeline: [{ $project: EVENT_FIELDS }] } },
  ]).catch(() => []);
  return JSON.parse(JSON.stringify(events)) as EventDoc[];
});
const loadAutoStop = cache(async () => {
  const [settings, preview] = await Promise.all([getAutoDeleteSettings(), getAutoDeletePreview()]);
  const p = preview as { events?: AutoDeleteEvent[]; count?: number; fallbackCount?: number };
  return {
    isEnabled: settings?.isEnabled || false,
    stopBeforeMinutes: settings?.stopBeforeMinutes || 120,
    scheduleIntervalMinutes: settings?.scheduleIntervalMinutes || 15,
    lastRunAt: settings?.lastRunAt ? new Date(settings.lastRunAt).toISOString() : null,
    totalEventsDeleted: settings?.totalEventsDeleted || 0,
    events: JSON.parse(JSON.stringify(p?.events || [])) as AutoDeleteEvent[],
    count: p?.count || 0,
    fallbackCount: p?.fallbackCount || 0,
  };
});

/** Seats on sale across both scrapers' inventory: the same sum the inventory page shows, without loading any rows. */
async function loadSeatTotal(): Promise<number> {
  await dbConnect();
  const r = await ConsecutiveGroup.aggregate([
    { $unionWith: { coll: EVENUE_GROUPS_COLLECTION } },
    { $group: { _id: null, seats: { $sum: '$inventory.quantity' } } },
  ]).catch(() => []);
  return r[0]?.seats || 0;
}

function timeUntilStop(eventDateTime: string, stopBeforeMinutes: number) {
  const diff = new Date(eventDateTime).getTime() - stopBeforeMinutes * 60_000 - Date.now();
  if (diff <= 0) return 'Imminent';
  const hours = Math.floor(diff / 3_600_000);
  const minutes = Math.floor((diff % 3_600_000) / 60_000);
  if (hours > 24) return `in ${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `in ${hours}h ${minutes}m`;
  return `in ${minutes}m`;
}

const card = 'bg-white rounded-2xl shadow-sm border border-slate-200';

export default function DashboardPage() {
  return (
    <div className="space-y-8">
      <SchedulerPing />

      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-3xl font-bold bg-gradient-to-r from-slate-800 to-slate-600 bg-clip-text text-transparent">Dashboard</h1>
          <p className="text-slate-600 mt-2">Welcome back! Here&apos;s what&apos;s happening with your events and inventory.</p>
        </div>
        <div className="mt-4 lg:mt-0 text-sm text-slate-500">
          Last updated: <LocalTime iso={new Date().toISOString()} format="time" />
        </div>
      </div>

      <Suspense fallback={<SkeletonCards n={4} />}><StatCards /></Suspense>
      <Suspense fallback={<SkeletonCards n={5} title />}><MonthlyOrders /></Suspense>
      <Suspense fallback={<SkeletonPanel lines={3} />}><ScorecardGlimpse /></Suspense>
      <Suspense fallback={<SkeletonPanel lines={3} />}><AutoStop /></Suspense>
      <Suspense fallback={null}><RecentlyStopped /></Suspense>
      <Suspense fallback={<SkeletonPanel lines={3} />}><RecentEvents /></Suspense>
    </div>
  );
}

/* ─────────────────────────── sections ───────────────────────────────────── */

async function StatCards() {
  const [events, totalSeats] = await Promise.all([loadEvents(), loadSeatTotal()]);
  const active = events.filter((e) => e.Skip_Scraping === false).length;
  const weekAgo = Date.now() - 7 * 86_400_000;
  const addedThisWeek = events.filter((e) => new Date(e.createdAt).getTime() >= weekAgo).length;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
      <StatCard label="Total Events" value={events.length.toLocaleString()} icon={<Calendar className="w-6 h-6 text-white" />} iconBg="from-blue-500 to-blue-600"
        foot={<><TrendingUp className="w-4 h-4 text-green-500 mr-1" /><span className="text-green-600 font-medium">{addedThisWeek}</span><span className="text-slate-500 ml-1">this week</span></>} />
      <StatCard label="Total Inventory" value={totalSeats.toLocaleString()} icon={<Package className="w-6 h-6 text-white" />} iconBg="from-emerald-500 to-emerald-600"
        foot={<><Package className="w-4 h-4 text-emerald-500 mr-1" /><span className="text-emerald-600 font-medium">Seats</span><span className="text-slate-500 ml-1">available</span></>} />
      <StatCard label="Active Scraping" value={active.toLocaleString()} icon={<Activity className="w-6 h-6 text-white" />} iconBg="from-purple-500 to-purple-600"
        foot={<><span className="w-2 h-2 bg-green-500 rounded-full mr-2 animate-pulse" /><span className="text-green-600 font-medium">Active</span><span className="text-slate-500 ml-1">{active === 1 ? 'event' : 'events'}</span></>} />
      {/* The auto-stop preview can be slow; it fills its own card when ready */}
      <Suspense fallback={<div className={`${card} h-full min-h-28 animate-pulse`} aria-busy="true" />}><AutoStopCard /></Suspense>
    </div>
  );
}

async function AutoStopCard() {
  const a = await loadAutoStop();
  return (
    <StatCard label="Auto-Stop" value={String(a.count)} icon={<Timer className="w-6 h-6 text-white" />}
      iconBg={a.isEnabled ? 'from-orange-500 to-orange-600' : 'from-slate-400 to-slate-500'}
      foot={a.isEnabled
        ? <><span className="w-2 h-2 bg-orange-500 rounded-full mr-2 animate-pulse" /><span className="text-orange-600 font-medium">Pending</span><span className="text-slate-500 ml-1">stop</span></>
        : <><Shield className="w-4 h-4 text-slate-400 mr-1" /><span className="text-slate-500 font-medium">Disabled</span></>} />
  );
}

async function MonthlyOrders() {
  const s = await getMonthlyStats().catch(() => null);
  const rate = s?.fulfillRate ?? 0;
  const rateColor = rate >= 80 ? 'text-emerald-600' : rate >= 50 ? 'text-amber-600' : 'text-red-600';
  const rateBg = rate >= 80 ? 'from-emerald-500 to-emerald-600' : rate >= 50 ? 'from-amber-500 to-amber-600' : 'from-red-500 to-red-600';
  const v = (n: number | undefined) => (s ? String(n ?? 0) : '—');
  return (
    <div>
      <h3 className="text-lg font-semibold text-slate-800 mb-4">{new Date().toLocaleString('en-US', { month: 'long' })} Orders</h3>
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <MiniStat label="Total" value={v(s?.totalOrders)} icon={<ShoppingCart className="w-5 h-5 text-white" />} iconBg="from-slate-600 to-slate-700" />
        <MiniStat label="Delivered" value={v(s?.delivered)} icon={<Package className="w-5 h-5 text-white" />} iconBg="from-emerald-500 to-emerald-600" />
        <MiniStat label="Pending" value={v(s?.pending)} valueClass={(s?.pending ?? 0) > 0 ? 'text-blue-600' : undefined}
          icon={<Clock className="w-5 h-5 text-white" />} iconBg="from-blue-500 to-blue-600" />
        <MiniStat label="Rejected" value={v(s?.rejected)} valueClass={(s?.rejected ?? 0) > 0 ? 'text-red-600' : undefined}
          icon={<XCircle className="w-5 h-5 text-white" />} iconBg={(s?.rejected ?? 0) > 0 ? 'from-red-500 to-red-600' : 'from-slate-400 to-slate-500'} />
        <MiniStat label="Fill Rate" value={s ? `${rate}%` : '—'} valueClass={s ? rateColor : undefined}
          icon={<CheckCircle2 className="w-5 h-5 text-white" />} iconBg={s ? rateBg : 'from-slate-400 to-slate-500'} />
      </div>
    </div>
  );
}

async function AutoStop() {
  const a = await loadAutoStop();
  return (
    <div className={`${card} overflow-hidden`}>
      <div className="px-6 py-5 border-b border-slate-100 bg-gradient-to-r from-red-50 via-orange-50 to-amber-50">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${a.isEnabled ? 'bg-gradient-to-br from-red-500 to-orange-500' : 'bg-slate-300'}`}>
              <Timer className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-lg font-semibold text-slate-800">Upcoming Auto-Stop</h3>
              <p className="text-sm text-slate-500">
                Events that will be stopped <span className="font-medium text-orange-600">{a.stopBeforeMinutes}min</span> before event time (inventory cleared, event kept in DB)
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-3">
            <div className="hidden sm:flex items-center space-x-2">
              <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium ${a.isEnabled ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                {a.isEnabled ? <><CheckCircle2 className="w-3 h-3 mr-1" /> Enabled</> : <><Shield className="w-3 h-3 mr-1" /> Disabled</>}
              </span>
              <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-700">
                <Clock className="w-3 h-3 mr-1" /> Every {a.scheduleIntervalMinutes}m
              </span>
            </div>
            <Link href="/dashboard/export-csv" className="text-sm text-blue-600 hover:text-blue-700 font-medium flex items-center hover:bg-blue-50 px-3 py-1.5 rounded-lg transition-colors">
              Settings <ArrowUpRight className="w-3.5 h-3.5 ml-1" />
            </Link>
          </div>
        </div>
      </div>

      <div className="p-6">
        {!a.isEnabled ? (
          <div className="text-center py-10">
            <div className="w-16 h-16 bg-slate-100 rounded-2xl flex items-center justify-center mx-auto mb-4"><Shield className="w-8 h-8 text-slate-400" /></div>
            <p className="text-slate-600 font-medium mb-1">Auto-Stop is Disabled</p>
            <p className="text-slate-400 text-sm mb-4">Enable auto-stop in settings to automatically stop scraping and clear inventory before events take place.</p>
            <Link href="/dashboard/export-csv" className="inline-flex items-center px-4 py-2 text-sm font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors">
              Go to Settings <ArrowUpRight className="w-4 h-4 ml-1" />
            </Link>
          </div>
        ) : a.count === 0 ? (
          <div className="text-center py-10">
            <div className="w-16 h-16 bg-green-50 rounded-2xl flex items-center justify-center mx-auto mb-4"><CheckCircle2 className="w-8 h-8 text-green-500" /></div>
            <p className="text-green-700 font-medium mb-1">All Clear!</p>
            <p className="text-slate-400 text-sm">
              No events are within the {a.stopBeforeMinutes}-minute stop window right now. Checking every {a.scheduleIntervalMinutes} minutes.
            </p>
          </div>
        ) : (
          <div>
            <div className="flex items-start space-x-3 p-3 bg-amber-50 border border-amber-200 rounded-xl mb-4">
              <AlertTriangle className="w-5 h-5 text-amber-500 mt-0.5 flex-shrink-0" />
              <div>
                <p className="text-sm font-medium text-amber-800">{a.count} event{a.count !== 1 ? 's' : ''} will be stopped on the next run</p>
                <p className="text-xs text-amber-600 mt-0.5">
                  These events are within {a.stopBeforeMinutes} minutes of their event time. Scraping will be stopped and inventory cleared.
                </p>
              </div>
            </div>

            <ExpandableList moreLabel="Show {n} More Events">
              {a.events.map((e, i) => (
                <div key={e.id || i} className="flex items-center space-x-4 p-3 rounded-xl hover:bg-red-50/50 transition-colors duration-150 border border-transparent hover:border-red-100">
                  <div className="w-10 h-10 bg-gradient-to-br from-amber-100 to-orange-100 rounded-lg flex items-center justify-center flex-shrink-0">
                    <Shield className="w-5 h-5 text-amber-500" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-medium text-slate-800 truncate">{e.name}</h4>
                    <div className="flex items-center space-x-3 mt-0.5">
                      {e.venue && (
                        <span className="text-xs text-slate-500 flex items-center truncate max-w-[180px]">
                          <MapPin className="w-3 h-3 mr-1 flex-shrink-0" />{e.venue}
                        </span>
                      )}
                      <span className="text-xs text-slate-400"><LocalTime iso={e.dateTime} /></span>
                    </div>
                  </div>
                  {e.detectedTimezone && (
                    <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-blue-100 text-blue-700 flex-shrink-0">{e.detectedTimezone}</span>
                  )}
                  <div className="flex items-center space-x-2 flex-shrink-0">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${e.isStopped ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                      {e.isStopped ? 'Stopped' : 'Active'}
                    </span>
                    <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-700">{timeUntilStop(e.dateTime, a.stopBeforeMinutes)}</span>
                  </div>
                </div>
              ))}
            </ExpandableList>

            {a.fallbackCount > 0 && (
              <div className="mt-3 text-xs text-orange-600 flex items-center">
                <AlertTriangle className="w-3 h-3 mr-1" />
                {a.fallbackCount} event{a.fallbackCount !== 1 ? 's' : ''} using Eastern Time fallback — timezone could not be detected from venue
              </div>
            )}
          </div>
        )}

        {a.isEnabled && a.lastRunAt && (
          <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-400">
            <span>Last checked: <LocalTime iso={a.lastRunAt} /></span>
            <span>Total stopped: {a.totalEventsDeleted} events</span>
          </div>
        )}
      </div>
    </div>
  );
}

async function RecentlyStopped() {
  const stopped = ((await getLastDeletedEvents().catch(() => [])) || []) as LastDeletedEvent[];
  if (stopped.length === 0) return null;
  return (
    <div className={`${card} overflow-hidden`}>
      <div className="px-6 py-5 border-b border-slate-100 bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 flex items-center justify-center"><Shield className="w-5 h-5 text-white" /></div>
          <div>
            <h3 className="text-lg font-semibold text-slate-800">Recently Auto-Stopped</h3>
            <p className="text-sm text-slate-500">{stopped.length} event{stopped.length !== 1 ? 's' : ''} stopped &amp; inventory cleared (auto-clears after 24h)</p>
          </div>
        </div>
      </div>
      <div className="p-6">
        <ExpandableList className="space-y-3" moreLabel="Show {n} More">
          {stopped.map((evt, i) => (
            <div key={`${evt.eventId}-${i}`} className="p-4 rounded-xl bg-gradient-to-r from-slate-50 to-amber-50/30 border border-slate-100 hover:border-amber-200 transition-colors">
              <div className="flex items-start justify-between">
                <div className="flex-1 min-w-0">
                  <h4 className="text-sm font-semibold text-slate-800 truncate">{evt.eventName}</h4>
                  {evt.venue && (
                    <div className="flex items-center mt-1">
                      <MapPin className="w-3 h-3 mr-1 text-slate-400 flex-shrink-0" />
                      <span className="text-xs text-slate-500 truncate">{evt.venue}</span>
                    </div>
                  )}
                </div>
                {evt.reason === 'low-seat'
                  ? <span className="ml-3 inline-flex px-2 py-0.5 rounded-full text-[10px] font-medium bg-rose-100 text-rose-700 flex-shrink-0">Low seats{evt.seatsLeft != null ? ` · ${evt.seatsLeft} left` : ''}</span>
                  : <span className="ml-3 inline-flex px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-100 text-amber-700 flex-shrink-0">Event time</span>}
              </div>
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="flex items-center space-x-2 px-3 py-2 rounded-lg bg-green-50 border border-green-100">
                  <div className="w-6 h-6 rounded-md bg-green-500 flex items-center justify-center flex-shrink-0"><span className="text-[9px] font-bold text-white">PKT</span></div>
                  <div>
                    <div className="text-[10px] text-green-600 font-medium">Pakistan Time</div>
                    <div className="text-xs font-semibold text-green-800 tabular-nums">{evt.pktTimeAtDeletion}</div>
                  </div>
                </div>
                <div className="flex items-center space-x-2 px-3 py-2 rounded-lg bg-blue-50 border border-blue-100">
                  <div className="w-6 h-6 rounded-md bg-blue-500 flex items-center justify-center flex-shrink-0"><span className="text-[9px] font-bold text-white">{evt.timezoneAbbr || 'TZ'}</span></div>
                  <div>
                    <div className="text-[10px] text-blue-600 font-medium">Event Location</div>
                    <div className="text-xs font-semibold text-blue-800 tabular-nums">{evt.localTimeAtDeletion}</div>
                  </div>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                <span>Event: <LocalTime iso={evt.eventDateTime} /></span>
                <span>Stopped: <LocalTime iso={evt.deletedAt} /></span>
              </div>
            </div>
          ))}
        </ExpandableList>
      </div>
    </div>
  );
}

async function RecentEvents() {
  const recent = [...(await loadEvents())]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 5);
  return (
    <div className={`${card} p-6`}>
      <div className="flex items-center justify-between mb-6">
        <h3 className="text-lg font-semibold text-slate-800">Recent Events</h3>
        <Link href="/dashboard/events" className="text-blue-600 hover:text-blue-700 font-medium text-sm flex items-center transition-colors duration-200 hover:bg-blue-50 px-3 py-1 rounded-lg">
          View All <ArrowUpRight className="w-4 h-4 ml-1" />
        </Link>
      </div>
      {recent.length === 0 ? (
        <div className="text-center py-12">
          <Calendar className="w-12 h-12 text-slate-300 mx-auto mb-4" />
          <p className="text-slate-500 font-medium">No recent events</p>
          <p className="text-slate-400 text-sm">Events will appear here once you add them</p>
        </div>
      ) : (
        <div className="space-y-4">
          {recent.map((e) => (
            <div key={String(e._id)} className="flex items-center space-x-4 p-4 hover:bg-slate-50 rounded-xl transition-colors duration-200">
              <div className="w-12 h-12 bg-gradient-to-br from-blue-100 to-indigo-100 rounded-lg flex items-center justify-center"><Calendar className="w-6 h-6 text-blue-600" /></div>
              <div className="flex-1 min-w-0">
                <h4 className="font-medium text-slate-800 truncate">{e.Event_Name}</h4>
                <div className="flex items-center space-x-4 mt-1">
                  <span className="text-sm text-slate-500">{e.Venue || 'N/A'}</span>
                  <span className="text-sm text-slate-400">•</span>
                  <span className="text-sm text-slate-500"><LocalTime iso={e.Event_DateTime} format="date" /></span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-medium text-slate-800">{e.Available_Seats || 0} seats</div>
                <div className="text-xs text-slate-400">available</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────── small pieces ───────────────────────────────── */

function StatCard({ label, value, icon, iconBg, foot }: { label: string; value: string; icon: React.ReactNode; iconBg: string; foot: React.ReactNode }) {
  return (
    <div className={`${card} p-6 hover:shadow-md transition-shadow duration-200`}>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-slate-500 mb-1">{label}</p>
          <div className="text-3xl font-bold text-slate-800">{value}</div>
          <div className="flex items-center mt-2 text-sm">{foot}</div>
        </div>
        <div className={`w-12 h-12 bg-gradient-to-br ${iconBg} rounded-xl flex items-center justify-center`}>{icon}</div>
      </div>
    </div>
  );
}

function MiniStat({ label, value, icon, iconBg, valueClass }: { label: string; value: string; icon: React.ReactNode; iconBg: string; valueClass?: string }) {
  return (
    <div className={`${card} p-5 hover:shadow-md transition-shadow duration-200`}>
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-slate-500 mb-1">{label}</p>
          <div className={`text-3xl font-bold tabular-nums ${valueClass ?? 'text-slate-800'}`}>{value}</div>
        </div>
        <div className={`w-11 h-11 bg-gradient-to-br ${iconBg} rounded-xl flex items-center justify-center`}>{icon}</div>
      </div>
    </div>
  );
}

function SkeletonCards({ n, title }: { n: number; title?: boolean }) {
  return (
    <div aria-busy="true">
      {title && <div className="h-6 w-40 bg-slate-200 rounded mb-4 animate-pulse" />}
      <div className={`grid grid-cols-2 ${n === 5 ? 'md:grid-cols-5' : 'md:grid-cols-2 lg:grid-cols-4'} gap-4`}>
        {Array.from({ length: n }).map((_, i) => <div key={i} className={`${card} h-28 animate-pulse`} />)}
      </div>
    </div>
  );
}

function SkeletonPanel({ lines }: { lines: number }) {
  return (
    <div className={`${card} p-6 animate-pulse`} aria-busy="true">
      <div className="h-6 w-48 bg-slate-200 rounded mb-6" />
      <div className="space-y-4">{Array.from({ length: lines }).map((_, i) => <div key={i} className="h-12 bg-slate-100 rounded-xl" />)}</div>
    </div>
  );
}
