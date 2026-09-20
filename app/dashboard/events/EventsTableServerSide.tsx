import React from 'react';
import Link from 'next/link';
import { 
  Calendar, MapPin, Users,
  AlertCircle, Clock, TrendingUp,
  ChevronUp, ChevronDown, ChevronsUpDown
} from 'lucide-react';
import { getPaginatedEventsAdvanced, getEventCounts, getInventoryCountsByType } from '@/actions/eventActions';
import EventsTableControls from './EventsTableControls';
import EventTableActions from './EventTableActions';
import PaginationControls from './PaginationControls';
import TimeAgo from './TimeAgo';
import { isEvenueEvent } from '@/lib/evenue';
import { isTelechargeEvent, TELECHARGE_STATUS_LABELS } from '@/lib/telecharge';
import { isAtgEvent, ATG_STATUS_LABELS } from '@/lib/atg';
import { isTicketscomEvent, TICKETSCOM_STATUS_LABELS } from '@/lib/ticketscom';

interface EventData {
  _id: string;
  Event_Name: string;
  Event_DateTime: string;
  Venue?: string;
  Available_Seats?: number;
  mapping_id?: string;
  Skip_Scraping?: boolean;
  Last_Updated?: string;
  updatedAt?: string;
  priceIncreasePercentage?: number;
  standardMarkupAdjustment?: number;
  resaleMarkupAdjustment?: number;
  brokerMarkupAdjustment?: number;
  standardQty?: number;
  resaleQty?: number;
  brokerQty?: number;
  standardRows?: number;
  resaleRows?: number;
  brokerRows?: number;
  includeStandardSeats?: boolean;
  includeResaleSeats?: boolean;
  eventType?: 'NFL' | 'MLB' | 'NHL' | 'NBA' | 'WNBA' | 'MLS' | 'College Football' | 'Tennis' | 'WWE' | 'Monster Jam' | 'Disney' | 'Other' | null;
  // Set on eVenue rows; absent on Ticketmaster ones, which predate it.
  Source?: string;
  URL?: string;
  // Set on Telecharge rows by that scraper.
  telecharge?: { status?: string; lastError?: string | null };
  // Set on ATG rows by that scraper.
  atg?: { status?: string; lastError?: string | null };
  // Set on tickets.com rows by that scraper.
  ticketscom?: { status?: string; lastError?: string | null };
}

/**
 * Marks which scraper owns the row.
 *
 * The table lists both rosters together, so without this an operator cannot
 * tell why an eVenue row has no event type and a single markup — it just looks
 * like a Ticketmaster event with fields missing.
 */
function SourceBadge({ event }: { event: EventData }) {
  if (isTelechargeEvent(event)) {
    // A Telecharge row is one performance, matched to the show's calendar by the
    // scraper. When that match fails — wrong time, show already started — the
    // reason is written back on the row, and this is where the operator sees it.
    const status = event.telecharge?.status || 'pending';
    const problem = status === 'unresolved' || status === 'not_on_sale' || status === 'error';
    return (
      <span className="inline-flex items-center gap-1 shrink-0" title={event.telecharge?.lastError || TELECHARGE_STATUS_LABELS[status] || status}>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shadow-[inset_0_0_0_1px_rgba(255,255,255,0.5)] bg-rose-100 text-rose-800 border-rose-300/80">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" aria-hidden="true" />
          Telecharge
        </span>
        {problem && (
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border bg-amber-50 text-amber-800 border-amber-300">
            <AlertCircle size={10} aria-hidden="true" />
            {TELECHARGE_STATUS_LABELS[status] || status}
          </span>
        )}
      </span>
    );
  }
  if (isAtgEvent(event)) {
    // Same as Telecharge: one performance, and the scraper's reason when it
    // cannot match or scrape it.
    const status = event.atg?.status || 'pending';
    const problem = status === 'unresolved' || status === 'not_on_sale' || status === 'unsupported' || status === 'error';
    return (
      <span className="inline-flex items-center gap-1 shrink-0" title={event.atg?.lastError || ATG_STATUS_LABELS[status] || status}>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shadow-[inset_0_0_0_1px_rgba(255,255,255,0.5)] bg-teal-100 text-teal-800 border-teal-300/80">
          <span className="w-1.5 h-1.5 rounded-full bg-teal-500" aria-hidden="true" />
          ATG
        </span>
        {problem && (
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border bg-amber-50 text-amber-800 border-amber-300">
            <AlertCircle size={10} aria-hidden="true" />
            {ATG_STATUS_LABELS[status] || status}
          </span>
        )}
      </span>
    );
  }
  if (isTicketscomEvent(event)) {
    const status = event.ticketscom?.status || 'pending';
    const problem = status === 'unresolved' || status === 'not_on_sale' || status === 'error';
    return (
      <span className="inline-flex items-center gap-1 shrink-0" title={event.ticketscom?.lastError || TICKETSCOM_STATUS_LABELS[status] || status}>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shadow-[inset_0_0_0_1px_rgba(255,255,255,0.5)] bg-amber-100 text-amber-800 border-amber-300/80">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-hidden="true" />
          tickets.com
        </span>
        {problem && (
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border bg-amber-50 text-amber-800 border-amber-300">
            <AlertCircle size={10} aria-hidden="true" />
            {TICKETSCOM_STATUS_LABELS[status] || status}
          </span>
        )}
      </span>
    );
  }
  if (!isEvenueEvent(event)) return null;
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shadow-[inset_0_0_0_1px_rgba(255,255,255,0.5)] bg-violet-100 text-violet-800 border-violet-300/80 shrink-0">
      <span className="w-1.5 h-1.5 rounded-full bg-violet-500" aria-hidden="true" />
      eVenue
    </span>
  );
}

/** Single combined count, for rows with no standard/resale/broker split. */
function TotalBadge({ value }: { value?: number }) {
  return (
    <span className="inline-flex items-center text-[10px] font-semibold px-1 py-0 rounded border tabular-nums border-violet-200 bg-violet-50 text-violet-700">
      {(value ?? 0).toLocaleString()}
    </span>
  );
}

/**
 * An eVenue row is registered by URL alone — the scraper resolves the name,
 * date and venue on its first pass, usually within a couple of minutes. Until
 * then Event_Name is genuinely absent, and rendering it bare gives an empty
 * link that reads as a broken row rather than a pending one.
 */
function EventTitle({ event }: { event: EventData }) {
  if (event.Event_Name) return <>{event.Event_Name}</>;
  if (isEvenueEvent(event) || isTelechargeEvent(event) || isAtgEvent(event) || isTicketscomEvent(event)) {
    return <span className="italic text-gray-500 font-normal">Awaiting first scrape…</span>;
  }
  return <span className="text-gray-400">—</span>;
}

const EVENT_TYPE_BADGE: Record<string, { cls: string; dot: string }> = {
  NFL: { cls: 'bg-amber-100 text-amber-800 border-amber-300/80',    dot: 'bg-amber-500'   },
  MLB: { cls: 'bg-blue-100  text-blue-800  border-blue-300/80',     dot: 'bg-blue-500'    },
  NBA: { cls: 'bg-orange-100 text-orange-800 border-orange-300/80', dot: 'bg-orange-500'  },
  NHL: { cls: 'bg-sky-100   text-sky-800   border-sky-300/80',      dot: 'bg-sky-500'     },
  WNBA: { cls: 'bg-purple-100 text-purple-800 border-purple-300/80', dot: 'bg-purple-500' },
  MLS: { cls: 'bg-emerald-100 text-emerald-800 border-emerald-300/80', dot: 'bg-emerald-500' },
  'College Football': { cls: 'bg-teal-100 text-teal-800 border-teal-300/80', dot: 'bg-teal-500' },
  Tennis: { cls: 'bg-lime-100 text-lime-800 border-lime-300/80', dot: 'bg-lime-500' },
  WWE: { cls: 'bg-red-100 text-red-800 border-red-300/80', dot: 'bg-red-500' },
  'Monster Jam': { cls: 'bg-yellow-100 text-yellow-800 border-yellow-300/80', dot: 'bg-yellow-500' },
  Disney: { cls: 'bg-pink-100 text-pink-800 border-pink-300/80', dot: 'bg-pink-500' },
  Other: { cls: 'bg-violet-100 text-violet-800 border-violet-300/80', dot: 'bg-violet-500' },
};

function EventTypeBadge({ type }: { type?: string | null }) {
  if (!type) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border border-dashed border-slate-300 text-slate-400 bg-white">
        <span className="w-1.5 h-1.5 rounded-full bg-slate-300" aria-hidden="true" />
        Unset
      </span>
    );
  }
  const cfg = EVENT_TYPE_BADGE[type] || EVENT_TYPE_BADGE.Other;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border shadow-[inset_0_0_0_1px_rgba(255,255,255,0.5)] ${cfg.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
      {type}
    </span>
  );
}

interface ResolvedSearchParams {
  page?: string;
  search?: string;
  limit?: string;
  dateFrom?: string;
  dateTo?: string;
  venue?: string;
  scrapingStatus?: string;
  sortBy?: string;
  sortOrder?: string;
  seatMin?: string;
  seatMax?: string;
  eventType?: string;
}

// Sortable column header (server-renderable link)
function SortableHeader({
  children,
  sortKey,
  currentSortBy,
  currentSortOrder,
  sp,
  className,
}: {
  children: React.ReactNode;
  sortKey: string;
  currentSortBy: string;
  currentSortOrder: string;
  sp: ResolvedSearchParams;
  className?: string;
}) {
  const isActive = currentSortBy === sortKey;
  const nextOrder = isActive && currentSortOrder === 'asc' ? 'desc' : 'asc';

  const params = new URLSearchParams();
  params.set('page', '1');
  if (sp.search) params.set('search', sp.search);
  if (sp.limit) params.set('limit', sp.limit);
  if (sp.dateFrom) params.set('dateFrom', sp.dateFrom);
  if (sp.dateTo) params.set('dateTo', sp.dateTo);
  if (sp.venue) params.set('venue', sp.venue);
  if (sp.scrapingStatus) params.set('scrapingStatus', sp.scrapingStatus);
  if (sp.seatMin) params.set('seatMin', sp.seatMin);
  if (sp.seatMax) params.set('seatMax', sp.seatMax);
  if (sp.eventType) params.set('eventType', sp.eventType);
  params.set('sortBy', sortKey);
  params.set('sortOrder', nextOrder);

  return (
    <Link
      href={`?${params.toString()}`}
      className={`inline-flex items-center gap-1 group hover:text-blue-600 transition-colors ${className ?? ''}`}
    >
      {children}
      {isActive && currentSortOrder === 'asc' ? (
        <ChevronUp size={12} className="text-blue-500 shrink-0" />
      ) : isActive && currentSortOrder === 'desc' ? (
        <ChevronDown size={12} className="text-blue-500 shrink-0" />
      ) : (
        <ChevronsUpDown size={12} className="text-gray-300 group-hover:text-gray-400 shrink-0" />
      )}
    </Link>
  );
}

interface PageProps {
  searchParams: Promise<ResolvedSearchParams>;
}

// Server component utilities
function formatDate(dateString?: string) {
  if (!dateString) return '—';
  return new Date(dateString).toLocaleDateString('en-US', { 
    year: 'numeric', 
    month: 'short', 
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function formatTime(dateString?: string) {
  if (!dateString) return '—';
  return new Date(dateString).toLocaleTimeString('en-US', { 
    hour: '2-digit', 
    minute: '2-digit',
    timeZone: 'UTC',
  });
}

// Status Badge Component
function StatusBadge({ isActive }: { isActive: boolean }) {
  if (isActive) {
    return (
      <div className="flex items-center">
        <div className="w-2 h-2 rounded-full mr-2 bg-blue-500"></div>
        <span className="px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
          Active
        </span>
      </div>
    );
  }
  
  return (
    <div className="flex items-center">
      <div className="w-2 h-2 rounded-full mr-2 bg-slate-400"></div>
      <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-50 text-slate-700 border border-slate-200">
        Inactive
      </span>
    </div>
  );
}

// Main Events Table Component (Server Component)
export default async function EventsTableServerSide({ searchParams }: PageProps) {
  const sp = await searchParams;

  const page = parseInt(sp.page || '1');
  const limit = parseInt(sp.limit || '100');
  const search = sp.search || '';
  
  // Build filters from search params
  const sortBy = sp.sortBy || 'updated';
  const sortOrder = sp.sortOrder || 'asc';

  const filters = {
    dateFrom: sp.dateFrom,
    dateTo: sp.dateTo,
    venue: sp.venue,
    scrapingStatus: sp.scrapingStatus || 'all',
    eventType: sp.eventType,
    sortBy,
    sortOrder,
    seatRange: {
      min: sp.seatMin,
      max: sp.seatMax,
    },
  };

  // Fetch data on server-side
  const [eventsResult, counts] = await Promise.all([
    getPaginatedEventsAdvanced(page, limit, search, filters),
    getEventCounts(),
  ]);
  
  const rawEvents: EventData[] = eventsResult.events || [];

  // Fetch standard/resale quantity counts for all fetched events
  const mappingIds = rawEvents.map((e) => e.mapping_id).filter(Boolean) as string[];
  const inventoryCounts = await getInventoryCountsByType(mappingIds);

  // Merge counts into event data
  const events: EventData[] = rawEvents.map((e) => ({
    ...e,
    standardQty: e.mapping_id ? (inventoryCounts[e.mapping_id]?.standard ?? 0) : 0,
    resaleQty: e.mapping_id ? (inventoryCounts[e.mapping_id]?.resale ?? 0) : 0,
    brokerQty: e.mapping_id ? (inventoryCounts[e.mapping_id]?.broker ?? 0) : 0,
    standardRows: e.mapping_id ? (inventoryCounts[e.mapping_id]?.standardRows ?? 0) : 0,
    resaleRows: e.mapping_id ? (inventoryCounts[e.mapping_id]?.resaleRows ?? 0) : 0,
    brokerRows: e.mapping_id ? (inventoryCounts[e.mapping_id]?.brokerRows ?? 0) : 0,
  }));
  const total = eventsResult.total || 0;
  const totalPages = eventsResult.totalPages || 1;

  return (
    <div className="space-y-3">
      {/* Search and Filter Controls */}
      <EventsTableControls
        currentPage={page}
        totalPages={totalPages}
        totalEvents={total}
        eventsPerPage={limit}
        searchTerm={search}
        filters={filters}
        activeCount={counts.active}
        grandTotal={counts.total}
      />

      {/* Error state */}
      {eventsResult.error && (
        <div className="bg-red-50 border border-red-200 text-red-800 p-4 rounded-lg">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-5 w-5" />
            <span>Error loading data: {eventsResult.error}</span>
          </div>
        </div>
      )}

      {/* Events Table */}
      {events.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-16 text-center">
          <div className="w-20 h-20 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-10 h-10 text-gray-400" />
          </div>
          <h3 className="text-lg font-semibold text-gray-700 mb-2">No events found</h3>
          <p className="text-gray-500 max-w-md mx-auto">
            No events match your current filters. Try adjusting your search criteria or create a new event.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full divide-y divide-gray-200 table-fixed">
              <colgroup>
                <col className="w-[70px]" />
                <col />
                <col className="w-[100px]" />
                <col className="w-[140px]" />
                <col className="w-[140px]" />
                <col className="w-[120px]" />
                <col className="w-[90px]" />
                <col className="w-[110px]" />
              </colgroup>
              <thead className="bg-gradient-to-r from-gray-50 to-gray-100">
                <tr>
                  <th className="px-2 py-2 text-left text-xs font-bold text-gray-600 uppercase tracking-wider">
                    Status
                  </th>
                  <th className="px-2 py-2 text-left text-xs font-bold text-gray-600 uppercase tracking-wider">
                    <SortableHeader sortKey="name" currentSortBy={sortBy} currentSortOrder={sortOrder} sp={sp}>
                      Event Details
                    </SortableHeader>
                  </th>
                  <th className="px-2 py-2 text-left text-xs font-bold text-gray-600 uppercase tracking-wider">
                    <SortableHeader sortKey="date" currentSortBy={sortBy} currentSortOrder={sortOrder} sp={sp}>
                      Date
                    </SortableHeader>
                  </th>
                  <th className="px-2 py-2 text-right text-xs font-bold text-gray-600 uppercase tracking-wider">
                    <SortableHeader sortKey="seats" currentSortBy={sortBy} currentSortOrder={sortOrder} sp={sp} className="justify-end">
                      Qty
                    </SortableHeader>
                  </th>
                  <th className="px-2 py-2 text-right text-xs font-bold text-gray-600 uppercase tracking-wider">Rows</th>
                  <th className="px-2 py-2 text-right text-xs font-bold text-gray-600 uppercase tracking-wider">
                    <SortableHeader sortKey="markup" currentSortBy={sortBy} currentSortOrder={sortOrder} sp={sp} className="justify-end">
                      Markup
                    </SortableHeader>
                  </th>
                  <th className="px-2 py-2 text-center text-xs font-bold text-gray-600 uppercase tracking-wider">
                    <SortableHeader sortKey="updated" currentSortBy={sortBy} currentSortOrder={sortOrder} sp={sp} className="justify-center">
                      Updated
                    </SortableHeader>
                  </th>
                  <th className="px-2 py-2 text-right text-xs font-bold text-gray-600 uppercase tracking-wider">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-100">
                {events.map((event) => {
                  const lastUpdated = event.Last_Updated || event.updatedAt;
                  const fresh = lastUpdated
                    ? Date.now() - new Date(lastUpdated).getTime() < 4 * 60 * 1000
                    : false;
                  const isActive = !event.Skip_Scraping;
                  // eVenue, Telecharge and ATG: primary box-office inventory at one markup.
                  const isSinglePrice = isEvenueEvent(event) || isTelechargeEvent(event) || isAtgEvent(event);
                  const stdIncluded = event.includeStandardSeats !== false;
                  const resIncluded = event.includeResaleSeats !== false;

                  return (
                    <tr
                      key={event._id}
                      className={`hover:bg-gray-50 transition-[background-color] duration-150 ${
                        isActive && fresh ? 'bg-blue-50 border-l-2 border-blue-400' : 
                        isActive && !fresh ? 'bg-amber-50 border-l-2 border-amber-400' :
                        'bg-gray-50/60 border-l-2 border-gray-300 opacity-75'
                      }`}
                    >
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        <StatusBadge isActive={isActive} />
                      </td>
                      
                      <td className="px-3 py-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Link
                              href={`/dashboard/events/${event._id}`}
                              className="text-gray-900 hover:text-blue-600 font-semibold text-sm transition-[color] duration-150 truncate"
                            >
                              <EventTitle event={event} />
                            </Link>
                            <SourceBadge event={event} />
                            {!isSinglePrice && <EventTypeBadge type={event.eventType} />}
                          </div>
                          <div className="flex items-center gap-2 text-xs text-gray-500 mt-0.5 min-w-0">
                            {event.Venue && (
                              <div className="flex items-center gap-0.5 min-w-0">
                                <MapPin size={11} aria-hidden="true" />
                                <span className="truncate max-w-[140px]">{event.Venue}</span>
                              </div>
                            )}
                            <span className="font-mono shrink-0 text-gray-400">{event.mapping_id || '—'}</span>
                          </div>
                        </div>
                      </td>
                      
                      <td className="px-2 py-1.5 whitespace-nowrap">
                        <div className="font-medium text-gray-900 text-xs tabular-nums">
                          {formatDate(event.Event_DateTime)}
                        </div>
                        <div className="text-[11px] text-gray-500 tabular-nums">
                          {formatTime(event.Event_DateTime)}
                        </div>
                      </td>
                      
                      <td className="px-2 py-1.5 whitespace-nowrap text-right">
                        {/* eVenue is primary box-office inventory sold at a price
                            level — there is no resale/broker split to show, so a
                            single total is the honest reading. */}
                        {isSinglePrice ? (
                          <TotalBadge value={event.standardQty} />
                        ) : (
                        <div className="inline-flex items-center gap-1 whitespace-nowrap">
                          <span className={`inline-flex items-center text-[10px] font-semibold px-1 py-0 rounded border tabular-nums ${
                            stdIncluded ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}><span className="mr-0.5 opacity-60 text-[9px]">S</span>{(event.standardQty ?? 0).toLocaleString()}</span>
                          <span className={`inline-flex items-center text-[10px] font-semibold px-1 py-0 rounded border tabular-nums ${
                            resIncluded ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}><span className="mr-0.5 opacity-60 text-[9px]">F</span>{Math.max(0, (event.resaleQty ?? 0) - (event.brokerQty ?? 0)).toLocaleString()}</span>
                          <span className={`inline-flex items-center text-[10px] font-semibold px-1 py-0 rounded border tabular-nums ${
                            resIncluded ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}><span className="mr-0.5 opacity-60 text-[9px]">B</span>{(event.brokerQty ?? 0).toLocaleString()}</span>
                        </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5 whitespace-nowrap text-right">
                        {isSinglePrice ? (
                          <TotalBadge value={event.standardRows} />
                        ) : (
                        <div className="inline-flex items-center gap-1 whitespace-nowrap">
                          <span className={`inline-flex items-center text-[10px] font-semibold px-1 py-0 rounded border tabular-nums ${
                            stdIncluded ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}><span className="mr-0.5 opacity-60 text-[9px]">S</span>{(event.standardRows ?? 0).toLocaleString()}</span>
                          <span className={`inline-flex items-center text-[10px] font-semibold px-1 py-0 rounded border tabular-nums ${
                            resIncluded ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}><span className="mr-0.5 opacity-60 text-[9px]">F</span>{Math.max(0, (event.resaleRows ?? 0) - (event.brokerRows ?? 0)).toLocaleString()}</span>
                          <span className={`inline-flex items-center text-[10px] font-semibold px-1 py-0 rounded border tabular-nums ${
                            resIncluded ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}><span className="mr-0.5 opacity-60 text-[9px]">B</span>{(event.brokerRows ?? 0).toLocaleString()}</span>
                        </div>
                        )}
                      </td>
                      
                      <td className="px-2 py-1.5 whitespace-nowrap text-right">
                        <div className="inline-flex flex-col items-end gap-1.5">
                          {/* Base markup */}
                          <span className={`font-bold text-xs px-2 py-0.5 rounded-full tabular-nums ${
                            (event.priceIncreasePercentage || 0) > 0
                              ? 'bg-rose-100 text-rose-700'
                              : (event.priceIncreasePercentage || 0) < 0
                                ? 'bg-blue-100 text-blue-700'
                                : 'bg-gray-100 text-gray-500'
                          }`}>
                            {(event.priceIncreasePercentage || 0) > 0 ? '+' : ''}{event.priceIncreasePercentage || 0}%
                          </span>
                          {/* S / R adjustments — Ticketmaster only. eVenue sells at
                              one price level, so per-channel adjustments do not
                              exist there and rendering them as 0% would imply a
                              knob the operator can turn. */}
                          {!isSinglePrice && (() => {
                            const stdAdj = event.standardMarkupAdjustment ?? 0;
                            const resAdj = event.resaleMarkupAdjustment ?? 0;
                            const brkAdj = event.brokerMarkupAdjustment ?? 0;
                            return (
                              <div className="flex items-center gap-1 whitespace-nowrap">
                                <span className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                                  stdAdj > 0 ? 'border-orange-200 bg-orange-50 text-orange-600'
                                  : stdAdj < 0 ? 'border-sky-200 bg-sky-50 text-sky-700'
                                  : 'border-gray-200 bg-white text-gray-400'
                                }`}>
                                  <span className="mr-0.5 opacity-50 text-[9px]">S</span>{stdAdj > 0 ? '+' : ''}{stdAdj}%
                                </span>
                                <span className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                                  resAdj > 0 ? 'border-orange-200 bg-orange-50 text-orange-600'
                                  : resAdj < 0 ? 'border-sky-200 bg-sky-50 text-sky-700'
                                  : 'border-gray-200 bg-white text-gray-400'
                                }`}>
                                  <span className="mr-0.5 opacity-50 text-[9px]">R</span>{resAdj > 0 ? '+' : ''}{resAdj}%
                                </span>
                                <span className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                                  brkAdj > 0 ? 'border-orange-200 bg-orange-50 text-orange-600'
                                  : brkAdj < 0 ? 'border-sky-200 bg-sky-50 text-sky-700'
                                  : 'border-gray-200 bg-white text-gray-400'
                                }`}>
                                  <span className="mr-0.5 opacity-50 text-[9px]">B</span>{brkAdj > 0 ? '+' : ''}{brkAdj}%
                                </span>
                              </div>
                            );
                          })()}
                        </div>
                      </td>

                      <td className="px-2 py-1.5 whitespace-nowrap text-center">
                        {lastUpdated ? (
                          <TimeAgo iso={lastUpdated} dateLabel={formatDate(lastUpdated)} />
                        ) : (
                          <span className="text-xs text-gray-400">Never</span>
                        )}
                      </td>
                      
                      <td className="px-2 py-1.5 whitespace-nowrap text-right">
                        <EventTableActions
                          eventId={event._id}
                          eventName={event.Event_Name || "this event"}
                          isScrapingActive={isActive}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile/Tablet Card Layout */}
          <div className="md:hidden divide-y divide-gray-200">
            {events.map((event) => {
              const lastUpdated = event.Last_Updated || event.updatedAt;
              const fresh = lastUpdated
                ? Date.now() - new Date(lastUpdated).getTime() < 4 * 60 * 1000
                : false;
              const isActive = !event.Skip_Scraping;
              const isSinglePrice = isEvenueEvent(event) || isTelechargeEvent(event) || isAtgEvent(event);
              const stdIncluded = event.includeStandardSeats !== false;
              const resIncluded = event.includeResaleSeats !== false;

              return (
                <div
                  key={event._id}
                  className={`p-4 ${isActive && fresh ? 'bg-blue-50 border-l-4 border-blue-500' : 
                    isActive && !fresh ? 'bg-yellow-50 border-l-4 border-yellow-500' :
                    'bg-gray-50 border-l-4 border-gray-300 opacity-70'
                  }`}
                >
                  <div className="space-y-3">
                    {/* Header Row */}
                    <div className="flex items-start justify-between">
                      <div className="flex-1 min-w-0">
                        <Link
                          href={`/dashboard/events/${event._id}`}
                          className="text-gray-900 hover:text-blue-600 font-semibold text-base transition-colors duration-200 block truncate"
                        >
                          <EventTitle event={event} />
                        </Link>
                        <div className="flex items-center gap-2 mt-1">
                          <StatusBadge isActive={isActive} />
                          <SourceBadge event={event} />
                          {!isSinglePrice && <EventTypeBadge type={event.eventType} />}
                        </div>
                      </div>
                      <EventTableActions
                        eventId={event._id}
                        eventName={event.Event_Name || "this event"}
                        isScrapingActive={isActive}
                        compact
                      />
                    </div>

                    {/* Details Grid */}
                    <div className="grid grid-cols-2 gap-3 text-sm">
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <Calendar size={14} className="text-gray-400" />
                          <div>
                            <div className="font-medium text-gray-900">{formatDate(event.Event_DateTime)}</div>
                            <div className="text-xs text-gray-500">{formatTime(event.Event_DateTime)}</div>
                          </div>
                        </div>
                        
                        {event.Venue && (
                          <div className="flex items-center gap-2">
                            <MapPin size={14} className="text-gray-400" />
                            <span className="text-gray-700 truncate">{event.Venue}</span>
                          </div>
                        )}
                      </div>
                      
                      <div className="space-y-2 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Users size={14} className="text-gray-400" />
                          {isSinglePrice ? <TotalBadge value={event.standardQty} /> : <>
                          <span className={`inline-flex items-center text-[11px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                            stdIncluded ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}>
                            <span className="mr-0.5 opacity-50 text-[9px]">S</span>{(event.standardQty ?? 0).toLocaleString()}
                          </span>
                          <span className={`inline-flex items-center text-[11px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                            resIncluded ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}>
                            <span className="mr-0.5 opacity-50 text-[9px]">R</span>{(event.resaleQty ?? 0).toLocaleString()}
                          </span>
                          <span className={`inline-flex items-center text-[11px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                            resIncluded ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`} title="Broker subset (incl. in R)">
                            <span className="mr-0.5 opacity-50 text-[9px]">B</span>{(event.brokerQty ?? 0).toLocaleString()}
                          </span>
                          </>}
                        </div>
                        <div className="flex items-center justify-end gap-1">
                          <span className="text-[10px] text-gray-400 mr-0.5">rows</span>
                          {isSinglePrice ? <TotalBadge value={event.standardRows} /> : <>
                          <span className={`inline-flex items-center text-[11px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                            stdIncluded ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}>
                            <span className="mr-0.5 opacity-50 text-[9px]">S</span>{(event.standardRows ?? 0).toLocaleString()}
                          </span>
                          <span className={`inline-flex items-center text-[11px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                            resIncluded ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`}>
                            <span className="mr-0.5 opacity-50 text-[9px]">R</span>{(event.resaleRows ?? 0).toLocaleString()}
                          </span>
                          <span className={`inline-flex items-center text-[11px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                            resIncluded ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-slate-200 bg-slate-50 text-slate-400 line-through opacity-50'
                          }`} title="Broker subset (incl. in R)">
                            <span className="mr-0.5 opacity-50 text-[9px]">B</span>{(event.brokerRows ?? 0).toLocaleString()}
                          </span>
                          </>}
                        </div>

                        <div className="flex flex-col items-end gap-1.5">
                          <div className="flex items-center justify-end gap-2">
                            <TrendingUp size={14} className="text-gray-400" />
                            <span className={`font-bold text-xs px-2 py-0.5 rounded-full tabular-nums ${
                              (event.priceIncreasePercentage || 0) > 0
                                ? 'bg-rose-100 text-rose-700'
                                : (event.priceIncreasePercentage || 0) < 0
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-gray-100 text-gray-500'
                            }`}>
                              {(event.priceIncreasePercentage || 0) > 0 ? '+' : ''}{event.priceIncreasePercentage || 0}%
                            </span>
                          </div>
                          {!isSinglePrice && (() => {
                            const stdAdj = event.standardMarkupAdjustment ?? 0;
                            const resAdj = event.resaleMarkupAdjustment ?? 0;
                            const brkAdj = event.brokerMarkupAdjustment ?? 0;
                            return (
                              <div className="flex items-center gap-1 whitespace-nowrap">
                                <span className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                                  stdAdj > 0 ? 'border-orange-200 bg-orange-50 text-orange-600'
                                  : stdAdj < 0 ? 'border-sky-200 bg-sky-50 text-sky-700'
                                  : 'border-gray-200 bg-white text-gray-400'
                                }`}>
                                  <span className="mr-0.5 opacity-50 text-[9px]">S</span>{stdAdj > 0 ? '+' : ''}{stdAdj}%
                                </span>
                                <span className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                                  resAdj > 0 ? 'border-orange-200 bg-orange-50 text-orange-600'
                                  : resAdj < 0 ? 'border-sky-200 bg-sky-50 text-sky-700'
                                  : 'border-gray-200 bg-white text-gray-400'
                                }`}>
                                  <span className="mr-0.5 opacity-50 text-[9px]">R</span>{resAdj > 0 ? '+' : ''}{resAdj}%
                                </span>
                                <span className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded border tabular-nums ${
                                  brkAdj > 0 ? 'border-orange-200 bg-orange-50 text-orange-600'
                                  : brkAdj < 0 ? 'border-sky-200 bg-sky-50 text-sky-700'
                                  : 'border-gray-200 bg-white text-gray-400'
                                }`}>
                                  <span className="mr-0.5 opacity-50 text-[9px]">B</span>{brkAdj > 0 ? '+' : ''}{brkAdj}%
                                </span>
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    </div>

                    {/* Footer */}
                    <div className="flex items-center justify-between text-xs text-gray-500 pt-2 border-t border-gray-200">
                      <div className="flex items-center gap-1">
                        <Clock size={12} />
                        <span>ID: {event.mapping_id || '—'}</span>
                      </div>
                      <div className={`font-medium ${
                        fresh ? 'text-blue-700' : 'text-yellow-700'
                      }`}>
                        {lastUpdated ? (
                          <TimeAgo iso={lastUpdated} dateLabel={formatDate(lastUpdated)} />
                        ) : 'Never'}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Pagination - Bottom of table */}
      {totalPages > 1 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 px-4 py-3">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="text-xs text-gray-500">
              Page <span className="font-semibold text-gray-700">{page}</span> of{' '}
              <span className="font-semibold text-gray-700">{totalPages}</span>
              {' '}·{' '}
              <span className="font-semibold text-gray-700">{total}</span> total events
            </div>
            <PaginationControls currentPage={page} totalPages={totalPages} />
          </div>
        </div>
      )}
    </div>
  );
}