import Link from 'next/link';
import {
  Zap, CheckCheck, Search, Ticket, ExternalLink, ArrowUpDown, CalendarDays,
  ChevronLeft, ChevronRight, Timer, TrendingDown, BellRing, BellOff,
} from 'lucide-react';

import { fetchDrops } from '@/lib/drops';
import type { DropDateRange, DropSort, DropRecord } from '@/lib/drops';
import { acknowledgeDrop, acknowledgeAllDrops, setDropHoldMinutes, setPriceDropSettings } from '@/actions/dropActions';
import DropsLive from './DropsLive';
import { DropWatchAlert } from '@/models/dropWatchModel';
import { DropJoin } from '@/models/dropJoinModel';
import { Event } from '@/models/eventModel';
import { undercutFor } from '@/lib/dropHold';

/**
 * Server-rendered drops view. All filter state lives in the URL, so filtering
 * and sorting are plain links the server resolves — no client state, no
 * client-side fetching. Only DropsLive ships JavaScript.
 */

export interface DropsSearchParams {
  status?: string;
  range?: string;
  sort?: string;
  q?: string;
  date?: string;
  page?: string;
  /** Ticket type: standard, fan or broker */
  type?: string;
  /** new_seats or price_cut */
  kind?: string;
}

const DATE_RANGES: { value: DropDateRange; label: string }[] = [
  { value: 'last2', label: 'Last 2 days' },
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'week', label: 'Next 7 days' },
  { value: 'past', label: 'Past' },
  { value: 'all', label: 'All dates' },
];

const SORT_OPTIONS: { value: DropSort; label: string }[] = [
  { value: 'onSale', label: 'On sale first — newest' },
  { value: 'eventDate', label: 'Event date — soonest' },
  { value: 'newest', label: 'Drop time — newest' },
  { value: 'oldest', label: 'Drop time — oldest' },
  { value: 'event', label: 'Event name — A→Z' },
  { value: 'seats', label: 'Most seats' },
  { value: 'price', label: 'Highest price' },
];

const TYPES = [
  { value: '', label: 'All types' },
  { value: 'standard', label: 'Standard' },
  { value: 'fan', label: 'Resale fan' },
  { value: 'broker', label: 'Resale broker' },
] as const;
const KINDS = [
  { value: '', label: 'Drops and cuts', title: 'New seats and price cuts' },
  { value: 'new_seats', label: 'New seats', title: 'Seats that were not on Ticketmaster before' },
  { value: 'price_cut', label: 'Price cuts', title: 'Seats we already listed, now cheaper than their own earlier price' },
  { value: 'undercut', label: 'Under its section', title: 'A new listing far cheaper than the cheapest other listing in its section' },
] as const;

const HOLD_PRESETS: number[] = [15, 30, 45, 60, 120, 240];

// Shared looks for the hold-rule controls
const FIELD = 'px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-purple-200 focus:border-purple-300';
const SAVE = 'px-3.5 py-2 text-sm font-semibold rounded-lg bg-purple-600 text-white hover:bg-purple-700 transition-colors';

const STATUSES = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'On Sale' },
  { value: 'gone', label: 'Gone' },
] as const;

/** Date/time formatting copied verbatim from EventsTableServerSide so a show
 *  reads identically on both screens. Event_DateTime is venue wall-clock
 *  encoded as UTC — dropping timeZone:'UTC' shifts evening shows a day. */
function formatEventDate(d?: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}
function formatEventTime(d?: string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleTimeString('en-US', {
    hour: '2-digit', minute: '2-digit', timeZone: 'UTC',
  });
}
/** Drop timestamps are real instants, so these render in the server locale. */
function clockTime(iso?: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}
function duration(seconds?: number | null) {
  if (seconds === null || seconds === undefined) return '—';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}

export default async function DropsView({
  searchParams,
  top,
  undercuts,
}: {
  searchParams: Promise<DropsSearchParams>;
  /** Shown under the counters, above the settings and the list: what drops earned and the watch areas */
  top?: React.ReactNode;
  /** The list for the "Under its section" filter. Those are found by the portal, not the tracker, so they have their own rows. */
  undercuts?: React.ReactNode;
}) {
  const sp = await searchParams;

  const range = (DATE_RANGES.find((r) => r.value === sp.range)?.value ?? 'last2') as DropDateRange;
  const sort = (SORT_OPTIONS.find((s) => s.value === sp.sort)?.value ?? 'onSale') as DropSort;
  const status = (STATUSES.find((s) => s.value === sp.status)?.value ?? 'all');
  const search = sp.q ?? '';
  const date = sp.date;
  const type = (TYPES.find((t) => t.value === sp.type)?.value ?? '') as '' | 'standard' | 'fan' | 'broker';
  const kind = (KINDS.find((k) => k.value === sp.kind)?.value ?? '') as '' | 'new_seats' | 'price_cut' | 'undercut';
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);

  const { stats, drops, resolvedDate, total, totalPages, pageSize, freshCount, holdMinutes, priceDropPct, priceDropAlertPct, discordWebhookUrl, cutKeepPct } = await fetchDrops({
    status, search, dateRange: range, sort, date, page, pageSize: 25, type: type || undefined, kind: kind === 'undercut' ? undefined : kind || undefined,
  });
  // Drops on this page whose listing the CSV build is also holding as an undercut: far cheaper than its section.
  // That is decided by the portal, not the tracker, so it is read from the hold log and matched by seats.
  const mappingOf = new Map((await Event.find({ Event_ID: { $in: [...new Set(drops.map((d) => d.eventId))] } }, { Event_ID: 1, mapping_id: 1, _id: 0 }).lean() as unknown as Array<{ Event_ID: string; mapping_id: string }>).map((e) => [e.Event_ID, String(e.mapping_id)]));
  const undercutHolds = await DropJoin.find(
    { reason: 'undercut', mapping_id: { $in: [...new Set(mappingOf.values())] }, heldAt: { $gte: new Date(Date.now() - 2 * 86_400_000) } },
    { mapping_id: 1, section: 1, row: 1, seats: 1, cutPct: 1, _id: 0 },
  ).lean() as unknown as Array<{ mapping_id: string; section: string; row: string; seats: string; cutPct?: number | null }>;
  const undercutOf = (d: DropRecord) => undercutFor(d, undercutHolds.filter((h) => h.mapping_id === mappingOf.get(d.eventId)));
  // Drops on this page that set off a watch-area alert
  const watched = new Set((await DropWatchAlert.find({ _id: { $in: drops.map((d) => String(d._id)) } }, { _id: 1 }).lean()).map((a) => String(a._id)));

  /** Build a link that changes one filter and preserves the rest. */
  const hrefWith = (patch: Partial<DropsSearchParams>) => {
    const next = new URLSearchParams();
    // Changing any filter resets to page 1 unless the patch sets a page itself
    const merged = { status, range, sort, q: search, date, type, kind, page: undefined, ...patch };
    if (merged.status && merged.status !== 'all') next.set('status', merged.status);
    if (merged.range && merged.range !== 'last2') next.set('range', merged.range);
    if (merged.sort && merged.sort !== 'onSale') next.set('sort', merged.sort);
    if (merged.q) next.set('q', merged.q);
    if (merged.date) next.set('date', merged.date);
    if (merged.type) next.set('type', merged.type);
    if (merged.kind) next.set('kind', merged.kind);
    if (merged.page && merged.page !== '1') next.set('page', String(merged.page));
    const qs = next.toString();
    return qs ? `/dashboard/drops?${qs}` : '/dashboard/drops';
  };

  // Group by event, preserving the sort order the database returned
  const grouped = new Map<string, DropRecord[]>();
  for (const d of drops) {
    if (!grouped.has(d.eventId)) grouped.set(d.eventId, []);
    grouped.get(d.eventId)!.push(d);
  }

  const activeSort = SORT_OPTIONS.find((s) => s.value === sort)!;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <Zap className="w-6 h-6 text-amber-500" />
            Seat Drops
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            New seats and price cuts on the events we track, as they appear, with an alarm when one lands.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {/* Keyed on the filters: changing one is a navigation, not an
              arrival, and without a remount the top row simply changing would
              ring the alarm. */}
          <DropsLive
            key={`${range}|${status}|${sort}|${search}|${page}|${type}|${kind}`}
            newestDropId={drops[0]?._id ?? null}
            newestIsFresh={drops[0]?.isFresh ?? false}
            freshCount={freshCount}
            unseenCount={stats.unseen}
            resolvedDate={resolvedDate}
          />
          <form action={acknowledgeAllDrops}>
            <button
              type="submit"
              disabled={stats.unseen === 0}
              className="px-3 py-2 text-sm rounded-lg bg-purple-600 text-white hover:bg-purple-700 disabled:opacity-50 flex items-center gap-2"
            >
              <CheckCheck className="w-4 h-4" /> Mark all seen
            </button>
          </form>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
        <StatTile label="Events with drops" value={stats.windowEvents} tone="blue"
          sub={`${(DATE_RANGES.find((r) => r.value === range)?.label ?? 'in this window').toLowerCase()} · ${stats.windowDrops} drops`} />
        <StatTile label="Drops on sale now" value={stats.active} tone="green" sub={`${stats.seatsActive} seats`} />
        <StatTile label="New in the last 15 minutes" value={stats.last15Min} tone="amber" sub="drops" />
        <StatTile label="Not marked seen" value={stats.unseen} tone={stats.unseen > 0 ? 'red' : 'slate'} sub="drops nobody has looked at yet" />
        <StatTile label="Gone again" value={stats.gone} tone="slate" sub="drops whose seats were withdrawn" />
        <StatTile label="Events with a drop on sale" value={stats.eventsAffected} tone="slate" sub="right now" />
      </div>
      <p className="-mt-3 text-xs text-slate-400">
        Totals cover every tracked event. The list below follows the filters you pick.
        {' '}Today resolves to {formatEventDate(`${resolvedDate}T12:00:00.000Z`)}.
        {' '}Drops for events that have already started are removed automatically.
      </p>

      {/* What is held out of the CSV, and for how long. Stored in the database
          and read by the scraper too, so each control moves both halves of the
          rule: what the scraper records, and what the CSV withholds. */}
      {top}

      <details className="group bg-white rounded-xl border border-slate-200 overflow-hidden">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-6 gap-y-1 px-5 py-3.5 [&::-webkit-details-marker]:hidden hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-300">
          <span className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Timer className="w-4 h-4 text-purple-600" aria-hidden />Hold and price-cut settings</span>
          <span className="text-sm text-slate-600">Hold <b className="font-semibold text-slate-900">{holdMinutes} min</b></span>
          <span className="text-sm text-slate-600">Price cuts from <b className="font-semibold text-slate-900">{priceDropPct > 0 ? `${priceDropPct}%` : 'off'}</b></span>
          <span className="text-sm text-slate-600">Keep <b className={`font-semibold ${cutKeepPct > 0 ? 'text-emerald-700' : 'text-slate-900'}`}>{cutKeepPct > 0 ? `${cutKeepPct}% of the cut` : 'none of the cut'}</b></span>
          <span className="text-sm text-slate-600">Discord <b className={`font-semibold ${discordWebhookUrl ? 'text-emerald-700' : 'text-slate-900'}`}>{discordWebhookUrl ? 'on' : 'off'}</b></span>
          <span className="ml-auto text-xs font-medium text-purple-700 group-open:hidden">Change</span>
          <span className="ml-auto hidden text-xs font-medium text-slate-500 group-open:inline">Close</span>
        </summary>
      <section aria-label="Hold rules" className="border-t border-slate-200 overflow-hidden grid lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* How long */}
        <div className="p-5">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-lg bg-purple-50 flex items-center justify-center shrink-0">
              <Timer className="w-5 h-5 text-purple-600" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-800">CSV hold</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                A drop or price cut joins the CSV once it has been on sale this long.
              </p>
            </div>
          </div>

          <form action={setDropHoldMinutes} className="flex items-center gap-2 mt-4">
            <label htmlFor="holdMinutes" className="sr-only">Hold, in minutes</label>
            <input
              id="holdMinutes"
              type="number"
              name="holdMinutes"
              defaultValue={holdMinutes}
              min={1}
              max={1440}
              className={FIELD + ' w-24'}
            />
            <span className="text-sm text-slate-500">minutes</span>
            <button type="submit" className={SAVE}>Save</button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5 mt-3">
            {HOLD_PRESETS.map((m) => (
              <form key={m} action={setDropHoldMinutes}>
                <input type="hidden" name="holdMinutes" value={m} />
                <button
                  type="submit"
                  aria-pressed={holdMinutes === m}
                  className={`px-2.5 py-1 text-xs rounded-full border transition-colors ${
                    holdMinutes === m
                      ? 'bg-purple-600 border-purple-600 text-white font-semibold'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {m < 60 ? `${m}m` : `${m / 60}h`}
                </button>
              </form>
            ))}
          </div>

          <p className="text-xs text-slate-400 mt-3">
            The scraper releases a held listing at the same moment.
          </p>
        </div>

        {/* Price cuts: detected and announced by the scraper, held like any drop */}
        <form action={setPriceDropSettings} className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-lg bg-orange-50 flex items-center justify-center shrink-0">
                <TrendingDown className="w-5 h-5 text-orange-600" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-800">Price cuts</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  A listing whose price falls sharply between two scrapes is held like a drop.
                </p>
              </div>
            </div>
            <span className={`shrink-0 text-[11px] font-semibold px-2 py-1 rounded-full ${
              priceDropPct > 0 ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'
            }`}>
              {priceDropPct > 0 ? `Holding ${priceDropPct}%+` : 'Off'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-4 mt-4">
            <div>
              <label htmlFor="priceDropPct" className="block text-xs font-medium text-slate-600 mb-1">Hold a fall of at least</label>
              <div className="flex items-center gap-2">
                <input id="priceDropPct" type="number" name="priceDropPct" defaultValue={priceDropPct} min={0} max={95} className={FIELD + ' w-20'} />
                <span className="text-sm text-slate-500">%</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">0 turns price cuts off.</p>
            </div>
            <div>
              <label htmlFor="priceDropAlertPct" className="block text-xs font-medium text-slate-600 mb-1">Alert on Discord from</label>
              <div className="flex items-center gap-2">
                <input id="priceDropAlertPct" type="number" name="priceDropAlertPct" defaultValue={priceDropAlertPct} min={0} max={95} className={FIELD + ' w-20'} />
                <span className="text-sm text-slate-500">%</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">Deeper cuts only, to keep the channel quiet.</p>
            </div>
          </div>

          <div className="mt-4 rounded-lg bg-slate-50 p-3">
            <label htmlFor="cutKeepPct" className="block text-xs font-medium text-slate-600 mb-1">Keep part of the cut as margin</label>
            <div className="flex items-center gap-2">
              <input id="cutKeepPct" type="number" name="cutKeepPct" defaultValue={cutKeepPct} min={0} max={75} className={FIELD + ' w-20'} />
              <span className="text-sm text-slate-500">% of the cut</span>
              <span className={`ml-auto text-[11px] font-semibold px-2 py-1 rounded-full ${cutKeepPct > 0 ? 'bg-green-100 text-green-700' : 'bg-slate-200 text-slate-600'}`}>{cutKeepPct > 0 ? 'On' : 'Off'}</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
              A price-cut or undercut drop is normally listed at our markup over its new, lower cost, so the buyer gets the whole cut.
              At 25, a listing that came in 40% cheaper is listed 30% cheaper instead, and the difference is extra profit.
              It applies for 24 hours from the start of the hold, then the listing goes back to its plain price. 0 turns it off.
            </p>
          </div>

          <div className="mt-4">
            <label htmlFor="discordWebhookUrl" className="flex items-center gap-1.5 text-xs font-medium text-slate-600 mb-1">
              {discordWebhookUrl
                ? <BellRing className="w-3.5 h-3.5 text-green-600" aria-hidden />
                : <BellOff className="w-3.5 h-3.5 text-slate-400" aria-hidden />}
              Discord webhook
              <span className={discordWebhookUrl ? 'text-green-700' : 'text-slate-400'}>
                {discordWebhookUrl ? '· alerts on' : '· none saved, no alerts are sent'}
              </span>
            </label>
            <div className="flex items-center gap-2">
              <input
                id="discordWebhookUrl"
                type="url"
                name="discordWebhookUrl"
                defaultValue={discordWebhookUrl}
                placeholder="https://discord.com/api/webhooks/…"
                className={FIELD + ' flex-1 min-w-0'}
              />
              <button type="submit" className={SAVE}>Save</button>
            </div>
          </div>
        </form>
      </section>
      </details>

      {/* Filters — links, resolved on the server. Page links land here, so a new page opens at the list, not the top. */}
      <div id="drop-list" className="scroll-mt-4 flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg overflow-hidden border border-slate-200">
          {DATE_RANGES.map(({ value, label }) => (
            <Link
              key={value}
              href={hrefWith({ range: value })}
              className={`px-3 py-2 text-sm flex items-center gap-1.5 ${
                range === value ? 'bg-purple-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {value === 'today' && <CalendarDays className="w-3.5 h-3.5" />}
              {label}
            </Link>
          ))}
        </div>

        <div className="flex rounded-lg overflow-hidden border border-slate-200">
          {STATUSES.map(({ value, label }) => (
            <Link
              key={value}
              href={hrefWith({ status: value })}
              className={`px-4 py-2 text-sm ${
                status === value ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}
            </Link>
          ))}
        </div>

        <div className="flex rounded-lg overflow-hidden border border-slate-200" role="group" aria-label="Ticket type">
          {TYPES.map(({ value, label }) => (
            <Link key={value} href={hrefWith({ type: value || undefined })} aria-current={type === value ? 'true' : undefined}
              className={`px-3 py-2 text-sm ${type === value ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{label}</Link>
          ))}
        </div>

        <div className="flex rounded-lg overflow-hidden border border-slate-200" role="group" aria-label="Kind of drop">
          {KINDS.map(({ value, label, title }) => (
            <Link key={value} title={title} href={`${hrefWith({ kind: value || undefined })}#drop-list`} aria-current={kind === value ? 'true' : undefined}
              className={`px-3 py-2 text-sm ${kind === value ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{label}</Link>
          ))}
        </div>

        {/* GET form — works without JavaScript */}
        <form method="GET" action="/dashboard/drops" className="relative flex-1 min-w-[220px] max-w-md">
          {status !== 'all' && <input type="hidden" name="status" value={status} />}
          {range !== 'last2' && <input type="hidden" name="range" value={range} />}
          {sort !== 'onSale' && <input type="hidden" name="sort" value={sort} />}
          {date && <input type="hidden" name="date" value={date} />}
          {type && <input type="hidden" name="type" value={type} />}
          {kind && <input type="hidden" name="kind" value={kind} />}
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            name="q"
            defaultValue={search}
            placeholder="Search event, venue, section, row: e.g. raiders 527 17"
            aria-label="Search drops by event, venue, section and row"
            title="Each word narrows the list. A number matches a section or row exactly."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-purple-200"
          />
        </form>

        {/* Native disclosure — a dropdown with no JavaScript. The key remounts
            it whenever a filter changes, which closes it after a selection;
            <details> keeps its open state across client navigation otherwise,
            leaving the panel overlaying the list. */}
        <details key={`${sort}-${range}-${status}`} className="relative">
          <summary className="list-none cursor-pointer px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 flex items-center gap-2">
            <ArrowUpDown className="w-4 h-4 text-slate-400" />
            {activeSort.label}
          </summary>
          <div className="absolute right-0 mt-1 z-20 w-56 bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
            {SORT_OPTIONS.map(({ value, label }) => (
              <Link
                key={value}
                href={hrefWith({ sort: value })}
                className={`block px-3 py-2 text-sm hover:bg-slate-50 ${
                  sort === value ? 'bg-purple-50 text-purple-800 font-medium' : 'text-slate-700'
                }`}
              >
                {label}
              </Link>
            ))}
          </div>
        </details>
      </div>

      {/* Drops */}
      {kind === 'undercut' ? undercuts : drops.length === 0 ? (
        <div className="text-center py-16 text-slate-500 bg-white rounded-xl border border-slate-200">
          <Ticket className="w-8 h-8 mx-auto mb-3 text-slate-300" />
          {page > totalPages && total > 0 ? (
            // An out-of-range page lands here too, and "no drops recorded" would
            // be a lie — there are drops, just not this far in.
            <>
              <p className="font-medium">Page {page} is past the end</p>
              <p className="text-sm mt-1">
                There {total === 1 ? 'is' : 'are'} {total} drop{total === 1 ? '' : 's'} in this view.{' '}
                <Link href={hrefWith({ page: '1' })} className="text-purple-700 underline">
                  Back to page 1
                </Link>
              </p>
            </>
          ) : (
            <>
              <p className="font-medium">
                No drops {range === 'all' ? 'recorded yet' : `for ${DATE_RANGES.find((r) => r.value === range)?.label.toLowerCase()}`}
              </p>
              <p className="text-sm mt-1">
                A drop is written the moment new seat numbers appear on a tracked event.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {[...grouped.entries()].map(([eventId, eventDrops]) => (
            <div key={eventId} className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-semibold text-slate-800 flex items-center gap-2 flex-wrap">
                    <span>{eventDrops[0].event_name || eventId}</span>
                    {eventDrops[0].eventMissing && (
                      <span
                        className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 uppercase"
                        title="No matching row in the events collection — the event may have been deleted"
                      >
                        Event deleted
                      </span>
                    )}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {eventDrops[0].venue_name || 'Unknown venue'}{` · ${eventId}`}
                  </p>
                </div>

                <div className="flex items-center gap-4 shrink-0">
                  <div className="text-right">
                    <p className="text-sm font-medium text-slate-800">{formatEventDate(eventDrops[0].event_date)}</p>
                    <p className="text-xs text-slate-500">{formatEventTime(eventDrops[0].event_date)}</p>
                  </div>
                  <span className="text-xs px-2 py-1 rounded-full bg-slate-100 text-slate-600">
                    {eventDrops.length} drop{eventDrops.length === 1 ? '' : 's'}
                  </span>
                  {eventDrops[0].event_url ? (
                    <a
                      href={eventDrops[0].event_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open this event on Ticketmaster"
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg bg-purple-600 text-white hover:bg-purple-700 shadow-sm transition-colors whitespace-nowrap"
                    >
                      <ExternalLink className="w-4 h-4" /> View event
                    </a>
                  ) : (
                    <span
                      title="No event URL — the event row is missing"
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold rounded-lg bg-slate-100 text-slate-400 cursor-not-allowed whitespace-nowrap"
                    >
                      <ExternalLink className="w-4 h-4" /> No link
                    </span>
                  )}
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {eventDrops.map((d) => <DropRow key={d._id} drop={d} holdMinutes={holdMinutes} watched={watched.has(String(d._id))} undercut={undercutOf(d)} />)}
              </div>
            </div>
          ))}

          {/* Pagination — links, so the server renders each page */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-4 pt-2">
              <p className="text-sm text-slate-500">
                Showing <span className="font-medium text-slate-700">{(page - 1) * pageSize + 1}</span>–
                <span className="font-medium text-slate-700">{Math.min(page * pageSize, total)}</span>
                {' '}of <span className="font-medium text-slate-700">{total}</span> drops
              </p>

              <div className="flex items-center gap-1">
                <PageLink href={`${hrefWith({ page: String(page - 1) })}#drop-list`} disabled={page <= 1} label="Previous">
                  <ChevronLeft className="w-4 h-4" />
                </PageLink>

                {pageWindow(page, totalPages).map((p, i) =>
                  p === null ? (
                    <span key={`gap-${i}`} className="px-2 text-slate-400">…</span>
                  ) : (
                    <Link
                      key={p}
                      href={`${hrefWith({ page: String(p) })}#drop-list`}
                      aria-current={p === page ? 'page' : undefined}
                      className={`min-w-[2.25rem] text-center px-3 py-2 text-sm rounded-lg border ${
                        p === page
                          ? 'bg-slate-800 text-white border-slate-800'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {p}
                    </Link>
                  )
                )}

                <PageLink href={`${hrefWith({ page: String(page + 1) })}#drop-list`} disabled={page >= totalPages} label="Next">
                  <ChevronRight className="w-4 h-4" />
                </PageLink>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** First, last, and the pages either side of the current one. */
function pageWindow(current: number, total: number): (number | null)[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set<number>([1, total, current, current - 1, current + 1]);
  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | null)[] = [];
  let prev = 0;
  for (const p of sorted) {
    if (prev && p - prev > 1) out.push(null);
    out.push(p);
    prev = p;
  }
  return out;
}

function PageLink({ href, disabled, label, children }: {
  href: string; disabled: boolean; label: string; children: React.ReactNode;
}) {
  if (disabled) {
    return (
      <span
        aria-disabled="true"
        title={`${label} (unavailable)`}
        className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed"
      >
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      aria-label={label}
      className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
    >
      {children}
    </Link>
  );
}

function StatTile({ label, value, sub, tone }: {
  label: string; value: number; sub: string;
  tone: 'green' | 'amber' | 'red' | 'slate' | 'blue';
}) {
  const tones = {
    blue: 'bg-blue-50 border-blue-200 text-blue-900',
    green: 'bg-green-50 border-green-200 text-green-900',
    amber: 'bg-amber-50 border-amber-200 text-amber-900',
    red: 'bg-red-50 border-red-200 text-red-900',
    slate: 'bg-white border-slate-200 text-slate-900',
  };
  return (
    <div className={`rounded-xl border p-4 ${tones[tone]}`}>
      <p className="text-xs font-medium opacity-80">{label}</p>
      <p className="text-2xl font-bold mt-1 tabular-nums">{value.toLocaleString('en-US')}</p>
      <p className="text-xs opacity-60 mt-0.5">{sub}</p>
    </div>
  );
}

/**
 * One added seat. Green = still on sale, struck grey = withdrawn again, so a
 * partially-pulled drop reads at a glance.
 */
function SeatChip({ seat, withdrawn }: { seat: string; withdrawn: boolean }) {
  return (
    <span
      title={withdrawn ? `Seat ${seat} — withdrawn` : `Seat ${seat} — on sale`}
      className={`inline-flex items-center justify-center min-w-[2rem] px-2 py-1 rounded-md border text-sm font-bold tabular-nums ${
        withdrawn
          ? 'bg-slate-100 border-slate-200 text-slate-400 line-through'
          : 'bg-green-50 border-green-300 text-green-800'
      }`}
    >
      {seat}
    </span>
  );
}

/** How far a drop is through its hold, in time. */
function maturityProgress(drop: DropRecord, holdMs: number) {
  const ageMs = Date.now() - new Date(drop.detectedAt).getTime();
  const minutesLeft = Math.max(0, Math.ceil((holdMs - ageMs) / 60_000));
  const percent = Math.min(100, Math.round((ageMs / holdMs) * 100));

  if (minutesLeft === 0) {
    return { percent: 100, label: 'Held long enough — joins the CSV on the next scrape' };
  }
  // Cycles are shown as evidence it is still being confirmed, not as a gate.
  const seen = drop.cyclesSeen ? `Confirmed ${drop.cyclesSeen}× · ` : '';
  return { percent, label: `${seen}~${minutesLeft} min until it joins the CSV` };
}

function DropRow({ drop, holdMinutes, watched, undercut }: { drop: DropRecord; holdMinutes: number; watched?: boolean; undercut?: { cutPct?: number | null } | null }) {
  const gone = drop.status === 'gone';
  const maturity = maturityProgress(drop, holdMinutes * 60_000);
  const priceCut = drop.kind === 'price_cut';
  const cutPct = priceCut && drop.oldPrice && drop.listPrice != null
    ? Math.round((1 - drop.listPrice / drop.oldPrice) * 100)
    : null;
  const partiallyGone =
    !gone && (drop.seatsRemaining?.length ?? 0) > 0 && drop.seatsRemaining!.length < drop.newSeatCount;

  return (
    <div
      id={`drop-${drop._id}`}
      data-drop-id={drop._id}
      data-fresh={drop.isFresh ? '1' : undefined}
      className={`px-5 py-4 flex flex-wrap items-start gap-4 transition-colors ${
        drop.isFresh
          ? 'bg-amber-50 shadow-[inset_3px_0_0_#f59e0b] drop-arrived'
          : gone
            ? 'bg-slate-50/60'
            : 'bg-white'
      }`}
    >
      <div className="w-28 shrink-0">
        {gone ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-full bg-slate-200 text-slate-700">
            GONE
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-full bg-green-100 text-green-800">
            <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" /> ON SALE
          </span>
        )}
        {/* "New" as in "landed moments ago", which is what the unacknowledged
            flag cannot tell you — that one marks anything not yet clicked. */}
        {drop.isFresh && (
          <span className="block mt-1.5 text-[10px] font-bold text-amber-700 uppercase tracking-wide">
            Just in
          </span>
        )}
        {!drop.seen && (
          <span className="block mt-1.5 text-[10px] font-semibold text-red-600 uppercase tracking-wide">New</span>
        )}
        {watched && (
          <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-purple-100 px-2 py-0.5 text-[10px] font-semibold text-purple-800" title="This drop landed in one of your watch areas and was alerted">
            <BellRing className="w-3 h-3" aria-hidden /> Watched
          </span>
        )}
      </div>

      <div className="flex-1 min-w-[280px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={`font-semibold ${gone ? 'text-slate-500' : 'text-slate-800'}`}>
            Section {drop.section} · Row {drop.row}
          </span>
          {/* What kind of ticket, then what happened to it: readable at a glance down the list */}
          <span className={`text-xs font-semibold px-2 py-0.5 rounded-md ring-1 ring-inset ${
            !drop.tags ? 'bg-slate-100 text-slate-600 ring-slate-200'
              : /broker/i.test(drop.tags) ? 'bg-red-50 text-red-700 ring-red-200'
              : /resale/i.test(drop.tags) ? 'bg-amber-50 text-amber-800 ring-amber-200'
              : 'bg-blue-50 text-blue-700 ring-blue-200'
          }`}>
            {!drop.tags ? 'Type not recorded'
              : /broker/i.test(drop.tags) ? 'Resale broker'
              : /fan/i.test(drop.tags) ? 'Resale fan'
              : /resale/i.test(drop.tags) ? 'Resale'
              : 'Standard'}
          </span>
          {priceCut ? (
            <span title="These same seats were listed before at a higher price" className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-md bg-orange-50 text-orange-800 ring-1 ring-inset ring-orange-200">
              <TrendingDown className="w-3 h-3" aria-hidden />
              Price cut{cutPct != null ? ` ${cutPct}%` : ''}
            </span>
          ) : (
            <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-green-50 text-green-800 ring-1 ring-inset ring-green-200">New seats</span>
          )}
          {undercut && (
            <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200" title="Priced far under the cheapest settled listing in its section, so it is held like a drop">
              Undercuts its section{undercut.cutPct ? ` by ${undercut.cutPct}%` : ''}
            </span>
          )}
          {drop.isNewListing && (
            <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 ring-1 ring-inset ring-purple-200">
              New listing
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-2">
          <span className={`text-xs font-bold px-2 py-1 rounded-md shrink-0 ${
            gone ? 'bg-slate-200 text-slate-600' : priceCut ? 'bg-orange-500 text-white' : 'bg-green-600 text-white'
          }`}>
            {priceCut ? '' : '+'}{drop.newSeatCount} seat{drop.newSeatCount === 1 ? '' : 's'}
          </span>
          <div className="flex flex-wrap gap-1.5">
            {drop.newSeats.map((seat) => (
              <SeatChip
                key={seat}
                seat={seat}
                withdrawn={gone || (drop.seatsRemaining ? !drop.seatsRemaining.includes(seat) : false)}
              />
            ))}
          </div>
        </div>

        <p className="text-xs text-slate-500 mt-1.5">
          {priceCut
            ? `Price fell${drop.oldPrice != null ? ` from $${drop.oldPrice.toFixed(2)}` : ''}${drop.listPrice != null ? ` to $${drop.listPrice.toFixed(2)}` : ''} per seat`
            : <>
                {drop.totalSeatsInRow != null
                  ? `Row went ${Math.max(0, drop.totalSeatsInRow - drop.newSeatCount)} → ${drop.totalSeatsInRow} seats`
                  : 'Row size unknown'}
                {drop.listPrice != null && ` · $${drop.listPrice.toFixed(2)} per seat`}
              </>}
        </p>

        {partiallyGone && (
          <p className="text-xs text-amber-700 mt-1 font-medium">
            {drop.newSeatCount - drop.seatsRemaining!.length} of {drop.newSeatCount} already withdrawn — struck seats are gone
          </p>
        )}
      </div>

      <div className="w-24 shrink-0 text-right">
        {priceCut && drop.oldPrice != null && (
          <p className="text-xs text-slate-400 line-through">
            <span className="sr-only">was </span>${drop.oldPrice.toFixed(2)}
          </p>
        )}
        <p className={`font-semibold ${gone ? 'text-slate-400' : priceCut ? 'text-orange-700' : 'text-slate-800'}`}>
          {drop.listPrice != null ? `$${drop.listPrice.toFixed(2)}` : '—'}
        </p>
        <p className="text-xs text-slate-400">per seat</p>
      </div>

      <div className="w-64 shrink-0 text-xs">
        {/* No icon here on purpose: one decorative SVG per row is ~50 inline
            <svg> trees in every refresh payload, for no information. */}
        <p className="text-slate-600">Appeared {clockTime(drop.detectedAt)}</p>
        {gone ? (
          <>
            <p className="text-slate-500 mt-1">Gone {clockTime(drop.goneAt)}</p>
            <p className="mt-1 font-medium text-slate-700">
              Lasted {drop.cyclesSeen ?? 1} cycle{(drop.cyclesSeen ?? 1) === 1 ? '' : 's'} · {duration(drop.secondsAlive)}
            </p>
          </>
        ) : (
          <>
            <p className="text-slate-500 mt-1">Still on sale</p>
            {/* Two gates, both required, so the bar tracks whichever is further
                off — a drop seen plenty of times can still be too young. */}
            <div
              className="mt-1 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden"
              title={`Held out of the CSV for ${holdMinutes} minutes`}
            >
              <div
                className="h-full bg-green-500 rounded-full"
                style={{ width: `${maturity.percent}%` }}
              />
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              {maturity.label}
            </p>
            {(drop.missCount ?? 0) > 0 && (
              <p className="mt-1 text-amber-700 font-medium">
                Missing for {drop.missCount} cycle{drop.missCount === 1 ? '' : 's'} — may be going
              </p>
            )}
          </>
        )}
      </div>

      <div className="shrink-0">
        {!drop.seen && (
          <form action={acknowledgeDrop}>
            <input type="hidden" name="id" value={drop._id} />
            <button
              type="submit"
              className="px-2.5 py-1.5 text-xs rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200"
            >
              Seen
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
